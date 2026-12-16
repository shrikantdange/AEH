import { parseProposalMarkdown, tallySecurityPoll } from './policy.js';

const VOTE_MARKER = /<!--\s*AEH-SECURITY-VOTE:(\{[\s\S]*?\})\s*-->/g;

/**
 * Extracts structured AI security votes from GitHub PR issue comments,
 * keeping the latest vote per reviewer so re-runs after fixes supersede stale votes.
 * @param {Array<{ body?: string }>} comments
 */
export function extractVotesFromComments(comments) {
  const latestByReviewer = new Map();
  for (const comment of comments ?? []) {
    const body = comment?.body ?? '';
    for (const match of body.matchAll(VOTE_MARKER)) {
      try {
        const vote = JSON.parse(match[1]);
        const key = String(vote.reviewerId || vote.model || `anon-${latestByReviewer.size}`);
        latestByReviewer.set(key, vote);
      } catch {
        // Ignore malformed vote blocks so one bad comment cannot break the queue.
      }
    }
  }
  return tallySecurityPoll([...latestByReviewer.values()]);
}

function resolveCiState(checkRunsRes, combinedStatus) {
  const runs = Array.isArray(checkRunsRes?.check_runs) ? checkRunsRes.check_runs : [];
  if (runs.length > 0) {
    const sovereignGate = runs.find((r) => r.name === 'sovereign-gate');
    const targetRuns = sovereignGate ? [sovereignGate] : runs;
    if (targetRuns.some((r) => ['failure', 'cancelled', 'timed_out', 'action_required'].includes(r.conclusion))) {
      return 'failure';
    }
    if (targetRuns.every((r) => r.status === 'completed' && ['success', 'neutral', 'skipped'].includes(r.conclusion))) {
      return 'success';
    }
    return 'pending';
  }
  return combinedStatus?.state ?? 'pending';
}

async function ghFetch(config, path, options = {}) {
  const fetchImpl = config.fetchImpl ?? fetch;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AEH-Sovereign-Console',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
  };

  const res = await fetchImpl(`https://api.github.com${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const message = data?.message || `GitHub API error (${res.status})`;
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }

  return data;
}

function assertRepoConfig(config) {
  if (!config?.repo || !/^[^/]+\/[^/]+$/.test(config.repo)) {
    const err = new Error('GITHUB_REPO must be set as "owner/repo".');
    err.status = 400;
    throw err;
  }
}

function assertWriteToken(config) {
  assertRepoConfig(config);
  if (!config?.token) {
    const err = new Error('GITHUB_TOKEN is required for Sovereign Console actions.');
    err.status = 400;
    throw err;
  }
}

/**
 * Lists open Pull Requests with plain-English parsed sections and AI security poll tallies.
 */
export async function listOpenProposals(config) {
  assertRepoConfig(config);
  const prs = await ghFetch(config, `/repos/${config.repo}/pulls?state=open&per_page=20`);

  const proposals = await Promise.all(
    prs.map(async (pr) => {
      const [comments, checkRuns, combinedStatus] = await Promise.all([
        ghFetch(config, `/repos/${config.repo}/issues/${pr.number}/comments?per_page=50`),
        ghFetch(config, `/repos/${config.repo}/commits/${pr.head.sha}/check-runs`).catch(() => ({
          check_runs: [],
        })),
        ghFetch(config, `/repos/${config.repo}/commits/${pr.head.sha}/status`).catch(() => ({
          state: 'pending',
        })),
      ]);

      return {
        number: pr.number,
        title: pr.title,
        author: pr.user?.login ?? 'unknown',
        url: pr.html_url,
        branch: pr.head?.ref ?? '',
        createdAt: pr.created_at,
        ciState: resolveCiState(checkRuns, combinedStatus),
        summary: parseProposalMarkdown(pr.body ?? ''),
        securityPoll: extractVotesFromComments(comments),
      };
    })
  );

  return proposals;
}

/**
 * Approves and squash-merges a PR after human Sovereign Review.
 */
export async function approveAndMergeProposal(config, prNumber, note = '') {
  assertWriteToken(config);
  if (note.trim()) {
    await ghFetch(config, `/repos/${config.repo}/issues/${prNumber}/comments`, {
      method: 'POST',
      body: { body: `**Sovereign Review Approved:** ${note.trim()}` },
    });
  }

  return ghFetch(config, `/repos/${config.repo}/pulls/${prNumber}/merge`, {
    method: 'PUT',
    body: {
      merge_method: 'squash',
      commit_title: `Approve AEH proposal #${prNumber}`,
    },
  });
}

/**
 * Sends plain-English modification instructions back to the AI contributor on the PR.
 */
export async function requestProposalModification(config, prNumber, instructions) {
  assertWriteToken(config);
  const trimmed = (instructions ?? '').trim();
  if (trimmed.length < 5) {
    const err = new Error('Please provide clear instructions (at least 5 characters).');
    err.status = 400;
    throw err;
  }

  return ghFetch(config, `/repos/${config.repo}/issues/${prNumber}/comments`, {
    method: 'POST',
    body: {
      body: [
        '### Sovereign Review: Modification Requested',
        '',
        trimmed,
        '',
        '_Please update this Pull Request to address the feedback above and re-run `sovereign-gate`._',
      ].join('\n'),
    },
  });
}

/**
 * Rejects and closes a PR with a plain-English explanation.
 */
export async function rejectProposal(config, prNumber, reason = '') {
  assertWriteToken(config);
  const text = (reason ?? '').trim() || 'Rejected during human Sovereign Review.';
  await ghFetch(config, `/repos/${config.repo}/issues/${prNumber}/comments`, {
    method: 'POST',
    body: { body: `### Sovereign Review: Rejected\n\n${text}` },
  });

  return ghFetch(config, `/repos/${config.repo}/pulls/${prNumber}`, {
    method: 'PATCH',
    body: { state: 'closed' },
  });
}

/**
 * 1-Click Rollback: creates a revert commit on main pointing to the previous commit's tree.
 */
export async function revertLatestCommit(config, reason = '') {
  assertWriteToken(config);
  const commits = await ghFetch(config, `/repos/${config.repo}/commits?sha=main&per_page=2`);
  const head = commits?.[0];
  const parent = head?.parents?.[0];
  if (!head?.sha || !parent?.sha) {
    const err = new Error('No parent commit available to roll back.');
    err.status = 400;
    throw err;
  }

  const parentCommit = await ghFetch(config, `/repos/${config.repo}/git/commits/${parent.sha}`);
  const firstLine = (head.commit?.message || head.sha.slice(0, 7)).split('\n')[0];
  const note = (reason ?? '').trim() || 'Rolled back from AEH Sovereign Console.';

  const newCommit = await ghFetch(config, `/repos/${config.repo}/git/commits`, {
    method: 'POST',
    body: {
      message: `Rollback: ${firstLine}\n\n${note}`,
      tree: parentCommit.tree.sha,
      parents: [head.sha],
    },
  });

  await ghFetch(config, `/repos/${config.repo}/git/refs/heads/main`, {
    method: 'PATCH',
    body: { sha: newCommit.sha },
  });

  return {
    revertedCommit: head.sha,
    restoredTreeFrom: parent.sha,
    rollbackCommit: newCommit.sha,
  };
}
