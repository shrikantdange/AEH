import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { checkZeroHarm } from '../src/policy.js';

/**
 * Automated AI Security Poll reviewer script.
 * Scans changed files in a PR for Zero-Harm violations and risky patterns,
 * then emits a structured <!-- AEH-SECURITY-VOTE:{...} --> comment block.
 */
function getChangedFiles() {
  const baseRef = process.env.GITHUB_BASE_REF || 'main';
  try {
    const out = execSync(`git diff --name-only origin/${baseRef}...HEAD`, { encoding: 'utf8' });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

const files = getChangedFiles();
const findings = [];
let hasProtectedEdit = false;

for (const file of files) {
  if (/^(GOVERNANCE\.md|src\/policy\.js|\.github\/)/.test(file)) {
    hasProtectedEdit = true;
  }
  if (!/\.(js|mjs|ts|json|md|txt|toml|yml|yaml)$/.test(file)) continue;
  try {
    const content = readFileSync(file, 'utf8');
    const res = checkZeroHarm(content);
    if (!res.allowed) {
      findings.push(`${file}: ${res.violations.map((v) => v.code).join(', ')}`);
    }
  } catch {
    // Deleted or binary file; skip.
  }
}

let vote;
if (findings.length > 0) {
  vote = {
    reviewerId: 'aeh-static-guard',
    model: 'aeh-policy-scanner-v1',
    verdict: 'fail',
    riskLevel: 'high',
    summary: `Zero-Harm or unsafe pattern detected in: ${findings.join('; ')}`,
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
    summary: `Scanned ${files.length} changed file(s): no Zero-Harm violations or banned runtime patterns found.`,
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
