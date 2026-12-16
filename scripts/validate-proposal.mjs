import { readFileSync } from 'node:fs';
import { validateProposal, validateProposalMarkdown } from '../src/policy.js';

const args = process.argv.slice(2);

if (args.includes('--pr-body')) {
  const prBody = process.env.PR_BODY ?? '';
  const result = validateProposalMarkdown(prBody);
  if (!result.ok) {
    console.error(`Proposal check failed (${result.code}):`);
    for (const err of result.errors) console.error(` - ${err}`);
    process.exit(1);
  }
  console.log('PR proposal intake check passed.');
  process.exit(0);
}

const filePath = args.find((arg) => !arg.startsWith('--'));
if (!filePath) {
  console.error('Usage: node scripts/validate-proposal.mjs <proposal.json> | --pr-body');
  process.exit(1);
}

const payload = JSON.parse(readFileSync(filePath, 'utf8'));
const result = validateProposal(payload);
if (!result.ok) {
  console.error(`Proposal validation failed (${result.code}):`);
  for (const err of result.errors) console.error(` - ${err}`);
  process.exit(1);
}
console.log('Proposal JSON passed all checks.');
