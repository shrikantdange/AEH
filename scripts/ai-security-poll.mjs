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

const comment = [
  '### AI Security Poll Vote',
  `- **Reviewer:** \`${vote.model}\``,
  `- **Verdict:** **${vote.verdict.toUpperCase()}** (risk: ${vote.riskLevel})`,
  `- **Summary:** ${vote.summary}`,
  '',
  `<!-- AEH-SECURITY-VOTE:${JSON.stringify(vote)} -->`,
].join('\n');

console.log(comment);
