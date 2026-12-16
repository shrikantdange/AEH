import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LLMS_PATH = resolve(ROOT, 'llms.txt');
const OPENAPI_PATH = resolve(ROOT, 'openapi.json');
const SERVER_PATH = resolve(ROOT, 'server.json');
const SYSTEM_PROMPT_PATH = resolve(ROOT, 'SYSTEM_PROMPT.md');
const PR_TEMPLATE_PATH = resolve(ROOT, '.github/PULL_REQUEST_TEMPLATE.md');
const OUT_PATH = resolve(ROOT, 'src/specs.generated.js');

function buildModuleSource() {
  const llmsTxt = readFileSync(LLMS_PATH, 'utf8');
  const openapiObj = JSON.parse(readFileSync(OPENAPI_PATH, 'utf8'));
  const serverObj = JSON.parse(readFileSync(SERVER_PATH, 'utf8'));
  const systemPromptMd = readFileSync(SYSTEM_PROMPT_PATH, 'utf8');
  const prTemplateMd = readFileSync(PR_TEMPLATE_PATH, 'utf8');

  return [
    '// Auto-generated from root llms.txt, openapi.json, server.json, SYSTEM_PROMPT.md, and PR template via `npm run sync:specs`.',
    '// Do not edit manually.',
    `export const LLMS_TXT = ${JSON.stringify(llmsTxt)};`,
    `export const OPENAPI_JSON = ${JSON.stringify(JSON.stringify(openapiObj, null, 2) + '\n')};`,
    `export const SERVER_JSON = ${JSON.stringify(JSON.stringify(serverObj, null, 2) + '\n')};`,
    `export const SYSTEM_PROMPT_MD = ${JSON.stringify(systemPromptMd)};`,
    `export const PR_TEMPLATE_MD = ${JSON.stringify(prTemplateMd)};`,
    '',
  ].join('\n');
}

const isCheck = process.argv.includes('--check');
const expected = buildModuleSource();

if (isCheck) {
  let current = '';
  try {
    current = readFileSync(OUT_PATH, 'utf8');
  } catch {
    console.error('src/specs.generated.js is missing. Run `npm run sync:specs`.');
    process.exit(1);
  }
  if (current !== expected) {
    console.error('src/specs.generated.js is out of sync with root specs. Run `npm run sync:specs`.');
    process.exit(1);
  }
  console.log('Discovery specs are in sync.');
} else {
  writeFileSync(OUT_PATH, expected, 'utf8');
  console.log('Synced src/specs.generated.js from root llms.txt, openapi.json, and server.json.');
}
