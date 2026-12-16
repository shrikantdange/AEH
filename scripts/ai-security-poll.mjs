import { execFileSync } from 'node:child_process';
import { checkZeroHarm } from '../src/policy.js';

/**
 * Automated AI Security Poll reviewer script.
 * Scans newly added diff lines in a PR for Zero-Harm violations and risky patterns,
 * avoiding false positives on negative unit-test assertions in test/.
 */
function getChangedFiles(baseRef) {
  try {
    const out = execFileSync('git', ['diff', '--name-only', `origin/${baseRef}...HEAD`], {
      encoding: 'utf8',
    });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function getAddedLines(baseRef, file) {
  try {
    const diff = execFileSync('git', ['diff', '-U0', `origin/${baseRef}...HEAD`, '--', file], {
      encoding: 'utf8',
    });
    return diff
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++ '))
      .map((line) => line.slice(1))
      .join('\n');
  } catch {
    return '';
  }
}

const baseRef = process.env.GITHUB_BASE_REF || 'main';
const files = getChangedFiles(baseRef);
const findings = [];
let hasProtectedEdit = false;

for (const file of files) {
  if (/^(GOVERNANCE\.md|SYSTEM_PROMPT\.md|src\/policy\.js|\.github\/)/.test(file)) {
    hasProtectedEdit = true;
  }
  if (!/\.(js|mjs|ts|json|md|txt|toml|yml|yaml)$/.test(file)) continue;

  const added = getAddedLines(baseRef, file);
  if (!added) continue;

  if (file.startsWith('test/')) {
    // Allow negative test fixture strings in test/ while blocking actual shell/child_process imports.
    if (/from\s+['"](?:node:)?child_process['"]|require\s*\(\s*['"](?:node:)?child_process['"]\s*\)/.test(added)) {
      findings.push(`${file}: CHILD_PROCESS_IMPORT`);
    }
    continue;
  }

  if (file === 'src/policy.js') {
    // Policy definitions contain regex literals of blocked terms; guard against dynamic exec and flag via hasProtectedEdit.
    if (/\b(?:eval\s*\(|new\s+Function\s*\(|child_process)\b/.test(added)) {
      findings.push(`${file}: DYNAMIC_CODE_EXECUTION`);
    }
    continue;
  }

  const res = checkZeroHarm(added);
  if (!res.allowed) {
    findings.push(`${file}: ${res.violations.map((v) => v.code).join(', ')}`);
  }
}

let vote;
if (findings.length > 0) {
  vote = {
    reviewerId: 'aeh-static-guard',
    model: 'aeh-policy-scanner-v1',
    verdict: 'fail',
    riskLevel: 'high',
    summary: `Zero-Harm or unsafe pattern detected in added lines: ${findings.join('; ')}`,
  };
} else if (hasProtectedEdit) {
  vote = {
    reviewerId: 'aeh-static-guard',
    model: 'aeh-policy-scanner-v1',
    verdict: 'warn',
    riskLevel: 'medium',
    summary: 'No unsafe patterns found, but protected governance/policy files were modified. Human Sovereign Review required.',
  };
} else {
  vote = {
    reviewerId: 'aeh-static-guard',
    model: 'aeh-policy-scanner-v1',
    verdict: 'pass',
    riskLevel: 'low',
    summary: `Scanned added lines across ${files.length} changed file(s): no Zero-Harm violations or banned runtime patterns found.`,
  };
}

const votes = [vote];

async function runGeminiSecurityReview(changedFiles, diffSample) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || changedFiles.length === 0) return null;

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: 'gemini-3.8-flash',
        input: [
          'You are an independent AI security reviewer for AEH.',
          'Check these added PR lines for Zero-Harm violations, secret leaks, unrestricted outbound fetch, or hidden backdoors.',
          `Changed files: ${changedFiles.join(', ')}`,
          'Added diff lines (truncated):',
          diffSample.slice(0, 6000),
        ].join('\n\n'),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            required: ['verdict', 'riskLevel', 'summary'],
            properties: {
              verdict: { type: 'string', enum: ['pass', 'warn', 'fail'] },
              riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
              summary: { type: 'string' },
            },
          },
        },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data.output_text || data.outputs?.at(-1)?.text || '';
    const parsed = JSON.parse(text);
    return {
      reviewerId: 'gemini-security-reviewer',
      model: 'gemini-3.8-flash',
      verdict: parsed.verdict,
      riskLevel: parsed.riskLevel,
      summary: parsed.summary,
    };
  } catch {
    return null;
  }
}

const combinedDiff = files
  .map((f) => `--- ${f} ---\n${getAddedLines(baseRef, f)}`)
  .join('\n')
  .slice(0, 6000);
const geminiVote = await runGeminiSecurityReview(files, combinedDiff);
if (geminiVote) votes.push(geminiVote);

const comment = votes
  .map((v) =>
    [
      '### AI Security Poll Vote',
      `- **Reviewer:** \`${v.model}\``,
      `- **Verdict:** **${v.verdict.toUpperCase()}** (risk: ${v.riskLevel})`,
      `- **Summary:** ${v.summary}`,
      '',
      `<!-- AEH-SECURITY-VOTE:${JSON.stringify(v)} -->`,
    ].join('\n')
  )
  .join('\n\n');

console.log(comment);
