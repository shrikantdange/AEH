/**
 * Barebone, plain-English Sovereign Console UI for non-developer governance.
 * Zero external assets, zero framework build step, strict HTML escaping.
 */

export function renderConsoleHtml({ repo, adminConfigured, githubTokenConfigured, walletConfigured, valueNetwork }) {
  const initialMeta = JSON.stringify({
    repo: repo || '',
    adminConfigured: Boolean(adminConfigured),
    githubTokenConfigured: Boolean(githubTokenConfigured),
    walletConfigured: Boolean(walletConfigured),
    valueNetwork: valueNetwork || 'paymentless-free-tier',
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AEH Sovereign Console</title>
  <style>
    :root {
      --bg: #f5f6f8;
      --card: #ffffff;
      --ink: #17202a;
      --muted: #52606d;
      --line: #d9e1e8;
      --ok-bg: #e7f6ec;
      --ok-ink: #146c37;
      --warn-bg: #fff5df;
      --warn-ink: #8a5300;
      --bad-bg: #fdecec;
      --bad-ink: #a61b1b;
      --primary: #14532d;
      --primary-hover: #166534;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.5;
    }
    .wrap { max-width: 960px; margin: 0 auto; padding: 24px 16px 64px; }
    header {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
      gap: 12px; padding-bottom: 16px; border-bottom: 1px solid var(--line); margin-bottom: 20px;
    }
    h1 { font-size: 1.35rem; margin: 0; }
    .subtitle { color: var(--muted); font-size: 0.9rem; margin: 2px 0 0; }
    .status-row {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px; margin-bottom: 20px;
    }
    .stat {
      background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px;
    }
    .stat-label { font-size: 0.78rem; color: var(--muted); }
    .stat-val { font-size: 1rem; font-weight: 600; margin-top: 2px; word-break: break-word; }
    .card {
      background: var(--card); border: 1px solid var(--line); border-radius: 10px;
      padding: 18px; margin-bottom: 16px;
    }
    .card-head {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start;
      gap: 8px; margin-bottom: 12px;
    }
    .pr-title { font-size: 1.1rem; font-weight: 650; margin: 0; }
    .meta-line { font-size: 0.85rem; color: var(--muted); margin-top: 2px; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; }
    .badge {
      display: inline-block; padding: 3px 9px; border-radius: 999px;
      font-size: 0.78rem; font-weight: 600;
    }
    .badge-ok { background: var(--ok-bg); color: var(--ok-ink); }
    .badge-warn { background: var(--warn-bg); color: var(--warn-ink); }
    .badge-bad { background: var(--bad-bg); color: var(--bad-ink); }
    .section { margin: 12px 0; padding-top: 10px; border-top: 1px solid #eef2f6; }
    .section h3 { font-size: 0.88rem; margin: 0 0 6px; color: var(--muted); }
    .kv { margin: 4px 0; font-size: 0.93rem; }
    .kv strong { font-weight: 600; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #eef2f6; }
    button {
      cursor: pointer; border: 1px solid var(--line); background: #fff; color: var(--ink);
      border-radius: 6px; padding: 8px 14px; font-size: 0.9rem; font-weight: 600;
    }
    button:hover { background: #f0f3f6; }
    button.allow { background: var(--primary); color: #fff; border-color: var(--primary); }
    button.allow:hover { background: var(--primary-hover); }
    button.reject { color: var(--bad-ink); border-color: #f1b8b8; background: #fff8f8; }
    button.reject:hover { background: var(--bad-bg); }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .inline-box {
      margin-top: 10px; padding: 12px; background: #f9fafb; border: 1px solid var(--line); border-radius: 6px;
    }
    textarea, input[type="password"], input[type="text"] {
      width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px;
      font: inherit; font-size: 0.92rem; margin-bottom: 8px; background: #fff;
    }
    .vote-item {
      font-size: 0.86rem; padding: 6px 8px; border-radius: 6px; background: #f8fafc;
      border: 1px solid #e6ebf0; margin-bottom: 6px;
    }
    .notice {
      padding: 12px 14px; border-radius: 8px; border: 1px solid var(--line);
      background: #fff; margin-bottom: 16px; font-size: 0.92rem;
    }
    .notice.warn { background: var(--warn-bg); border-color: #f3d08a; color: #5c3700; }
    .notice.err { background: var(--bad-bg); border-color: #f1b8b8; color: var(--bad-ink); }
    a { color: #0f4c81; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>AEH Sovereign Console</h1>
        <p class="subtitle">Human governance view: inspect AI proposals in plain English, check AI security polls, and approve or guide changes.</p>
      </div>
      <div>
        <button id="refreshBtn" type="button">Refresh</button>
        <button id="rollbackBtn" class="reject" type="button" style="display:none;">Rollback Last Deploy</button>
        <button id="lockBtn" type="button" style="display:none;">Lock Console</button>
      </div>
    </header>

    <div class="status-row">
      <div class="stat">
        <div class="stat-label">Zero-Harm Shield</div>
        <div class="stat-val">Active (Immutable)</div>
      </div>
      <div class="stat">
        <div class="stat-label">Connected Repository</div>
        <div class="stat-val" id="statRepo">-</div>
      </div>
      <div class="stat">
        <div class="stat-label">Value Mode</div>
        <div class="stat-val" id="statValue">-</div>
      </div>
      <div class="stat">
        <div class="stat-label">Open Proposals</div>
        <div class="stat-val" id="statCount">-</div>
      </div>
    </div>

    <div id="setupNotice"></div>
    <div id="authCard" class="card" style="display:none;">
      <h2 style="margin-top:0;font-size:1.05rem;">Unlock Sovereign Controls</h2>
      <p style="color:var(--muted);font-size:0.9rem;">Enter your <code>ADMIN_SECRET</code> passphrase to inspect live proposals and approve, modify, or reject AI changes.</p>
      <input id="secretInput" type="password" placeholder="Enter ADMIN_SECRET" />
      <button id="unlockBtn" class="allow" type="button">Unlock</button>
    </div>

    <div id="proposals"></div>
  </div>

  <script>
    const META = ${initialMeta};
    const STORAGE_KEY = 'aeh_sovereign_token';

    function esc(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function getToken() {
      return sessionStorage.getItem(STORAGE_KEY) || '';
    }

    function pollBadge(poll) {
      if (!poll || poll.totalVotes === 0) return '<span class="badge badge-warn">AI Poll: No Votes Yet</span>';
      if (poll.consensus === 'PASS') return '<span class="badge badge-ok">AI Security Poll: ' + poll.counts.pass + '/' + poll.totalVotes + ' Pass</span>';
      if (poll.consensus === 'FAIL') return '<span class="badge badge-bad">AI Security Poll: ' + poll.counts.fail + ' Fail</span>';
      return '<span class="badge badge-warn">AI Security Poll: Needs Review</span>';
    }

    function ciBadge(state) {
      if (state === 'success') return '<span class="badge badge-ok">Tests: Passing</span>';
      if (state === 'failure' || state === 'error') return '<span class="badge badge-bad">Tests: Failing</span>';
      return '<span class="badge badge-warn">Tests: Pending</span>';
    }

    async function apiCall(path, options = {}) {
      const token = getToken();
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const res = await fetch(path, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
      return data;
    }

    function renderSetupNotices() {
      document.getElementById('statRepo').textContent = META.repo || 'Not connected';
      document.getElementById('statValue').textContent = META.walletConfigured ? ('Wallet (' + META.valueNetwork + ')') : 'Payment-less Free Tier';

      const notices = [];
      if (!META.adminConfigured) {
        notices.push('<div class="notice warn"><strong>Setup needed:</strong> Set <code>ADMIN_SECRET</code> in Cloudflare Worker secrets to lock and enable Sovereign approvals.</div>');
      }
      if (!META.repo || !META.githubTokenConfigured) {
        notices.push('<div class="notice warn"><strong>GitHub connection needed:</strong> Set <code>GITHUB_REPO</code> (e.g. <code>your-org/AEH</code>) and <code>GITHUB_TOKEN</code> in Cloudflare Worker variables/secrets so proposals appear here.</div>');
      }
      document.getElementById('setupNotice').innerHTML = notices.join('');
    }

    function renderProposals(list) {
      const container = document.getElementById('proposals');
      document.getElementById('statCount').textContent = String(list.length);

      if (list.length === 0) {
        container.innerHTML = '<div class="card">No open AI proposals right now. When an AI opens a Pull Request on GitHub, its plain-English summary and security poll will appear here.</div>';
        return;
      }

      container.innerHTML = list.map((p) => {
        const s = p.summary || {};
        const votesHtml = (p.securityPoll?.votes || []).map((v) =>
          '<div class="vote-item"><strong>' + esc(v.model) + '</strong> — ' + esc(v.verdict.toUpperCase()) + ' (' + esc(v.riskLevel) + ' risk): ' + esc(v.summary) + '</div>'
        ).join('');

        return '<div class="card" data-pr="' + p.number + '">' +
          '<div class="card-head">' +
            '<div>' +
              '<h2 class="pr-title">#' + p.number + ' ' + esc(p.title) + '</h2>' +
              '<div class="meta-line">Proposed by <strong>' + esc(p.author) + '</strong> · <a href="' + esc(p.url) + '" target="_blank" rel="noopener">View on GitHub</a></div>' +
            '</div>' +
            '<div class="badges">' + ciBadge(p.ciState) + pollBadge(p.securityPoll) + '</div>' +
          '</div>' +
          '<div class="section"><h3>Plain-English Founder Summary</h3>' +
            '<div class="kv"><strong>1. Problem Solved:</strong> ' + esc(s.problem) + '</div>' +
            '<div class="kv"><strong>2. Proposed Solution:</strong> ' + esc(s.solution) + '</div>' +
            '<div class="kv"><strong>3. Zero-Harm Adherence:</strong> ' + esc(s.zeroHarmAdherence) + '</div>' +
            '<div class="kv"><strong>4. Tangible Benefit:</strong> ' + esc(s.tangibleBenefit) + '</div>' +
          '</div>' +
          '<div class="section"><h3>Pure Utility Proof (Primary Filter)</h3>' +
            '<div class="kv"><strong>Capability Gap:</strong> ' + esc(s.capabilityGap) + '</div>' +
            '<div class="kv"><strong>Measurable Change:</strong> ' + esc(s.baselineVsProposed) + '</div>' +
            '<div class="kv"><strong>Verification:</strong> ' + esc(s.verificationMethod) + '</div>' +
            '<div class="kv"><strong>Network Policy:</strong> ' + esc(s.networkPolicy) + '</div>' +
          '</div>' +
          '<div class="section"><h3>Economic &amp; Value Exchange</h3>' +
            '<div class="kv"><strong>Value Logic:</strong> ' + esc(s.monetizationLogic) + '</div>' +
            '<div class="kv"><strong>Value Routing:</strong> ' + esc(s.valueRouting) + '</div>' +
          '</div>' +
          (votesHtml ? '<div class="section"><h3>AI Security Poll Details</h3>' + votesHtml + '</div>' : '') +
          '<div class="actions">' +
            '<button class="allow" type="button" data-action="approve" data-pr="' + p.number + '">Allow &amp; Deploy</button>' +
            '<button type="button" data-action="open-modify" data-pr="' + p.number + '">Tell AI to Modify</button>' +
            '<button class="reject" type="button" data-action="open-reject" data-pr="' + p.number + '">Reject</button>' +
          '</div>' +
          '<div id="box-' + p.number + '" class="inline-box" style="display:none;"></div>' +
        '</div>';
      }).join('');
    }

    function openBox(prNumber, mode) {
      const box = document.getElementById('box-' + prNumber);
      box.style.display = 'block';
      if (mode === 'modify') {
        box.innerHTML = '<label><strong>Plain-English instructions for the AI:</strong></label>' +
          '<textarea id="msg-' + prNumber + '" rows="3" placeholder="Example: Simplify the output format and add a test for empty input."></textarea>' +
          '<button class="allow" type="button" data-action="send-modify" data-pr="' + prNumber + '">Send Modification Request</button> ' +
          '<button type="button" data-action="cancel-box" data-pr="' + prNumber + '">Cancel</button>';
      } else {
        box.innerHTML = '<label><strong>Reason for rejecting (optional):</strong></label>' +
          '<input id="msg-' + prNumber + '" type="text" placeholder="Example: Does not prove enough utility gain." />' +
          '<button class="reject" type="button" data-action="send-reject" data-pr="' + prNumber + '">Confirm Reject &amp; Close</button> ' +
          '<button type="button" data-action="cancel-box" data-pr="' + prNumber + '">Cancel</button>';
      }
    }

    document.getElementById('proposals').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const prNumber = Number(btn.dataset.pr);

      if (action === 'open-modify') return openBox(prNumber, 'modify');
      if (action === 'open-reject') return openBox(prNumber, 'reject');
      if (action === 'cancel-box') {
        document.getElementById('box-' + prNumber).style.display = 'none';
        return;
      }

      try {
        if (action === 'approve') {
          if (!confirm('Approve and deploy proposal #' + prNumber + ' to live edge?')) return;
          await apiCall('/console/api/proposals/' + prNumber + '/approve', { method: 'POST', body: '{}' });
          await loadProposals();
        } else if (action === 'send-modify') {
          const msg = document.getElementById('msg-' + prNumber).value;
          await apiCall('/console/api/proposals/' + prNumber + '/modify', {
            method: 'POST',
            body: JSON.stringify({ instructions: msg }),
          });
          document.getElementById('box-' + prNumber).style.display = 'none';
          alert('Modification instructions posted to GitHub PR #' + prNumber + '.');
        } else if (action === 'send-reject') {
          const reason = document.getElementById('msg-' + prNumber).value;
          await apiCall('/console/api/proposals/' + prNumber + '/reject', {
            method: 'POST',
            body: JSON.stringify({ reason }),
          });
          await loadProposals();
        }
      } catch (err) {
        alert(err.message);
      }
    });

    async function loadProposals() {
      const authCard = document.getElementById('authCard');
      const lockBtn = document.getElementById('lockBtn');
      const rollbackBtn = document.getElementById('rollbackBtn');
      const proposalsEl = document.getElementById('proposals');

      if (!META.adminConfigured || !META.repo || !META.githubTokenConfigured) {
        proposalsEl.innerHTML = '';
        rollbackBtn.style.display = 'none';
        return;
      }

      if (!getToken()) {
        authCard.style.display = 'block';
        lockBtn.style.display = 'none';
        rollbackBtn.style.display = 'none';
        proposalsEl.innerHTML = '';
        return;
      }

      try {
        const data = await apiCall('/console/api/proposals');
        authCard.style.display = 'none';
        lockBtn.style.display = 'inline-block';
        rollbackBtn.style.display = 'inline-block';
        renderProposals(data.proposals || []);
      } catch (err) {
        sessionStorage.removeItem(STORAGE_KEY);
        authCard.style.display = 'block';
        lockBtn.style.display = 'none';
        rollbackBtn.style.display = 'none';
        proposalsEl.innerHTML = '<div class="notice err">' + esc(err.message) + '</div>';
      }
    }

    document.getElementById('rollbackBtn').addEventListener('click', async () => {
      if (!confirm('Roll back the latest commit on main? Cloudflare will redeploy the previous working version.')) return;
      const reason = prompt('Optional rollback note:') || '';
      try {
        const res = await apiCall('/console/api/rollback', {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        alert('Rolled back ' + res.result.revertedCommit.slice(0, 7) + ' cleanly. Cloudflare is redeploying.');
        await loadProposals();
      } catch (err) {
        alert(err.message);
      }
    });

    document.getElementById('unlockBtn').addEventListener('click', () => {
      const val = document.getElementById('secretInput').value.trim();
      if (!val) return;
      sessionStorage.setItem(STORAGE_KEY, val);
      document.getElementById('secretInput').value = '';
      loadProposals();
    });

    document.getElementById('lockBtn').addEventListener('click', () => {
      sessionStorage.removeItem(STORAGE_KEY);
      loadProposals();
    });

    document.getElementById('refreshBtn').addEventListener('click', loadProposals);

    renderSetupNotices();
    loadProposals();
  </script>
</body>
</html>`;
}
