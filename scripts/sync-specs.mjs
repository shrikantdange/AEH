import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LLMS_PATH = resolve(ROOT, 'llms.txt');
const OPENAPI_PATH = resolve(ROOT, 'openapi.json');
const OUT_PATH = resolve(ROOT, 'src/specs.generated.js');

function buildModuleSource() {
  const llmsTxt = readFileSync(LLMS_PATH, 'utf8');
  const openapiRaw = readFileSync(OPENAPI_PATH, 'utf8');
  // Validate JSON parses cleanly before bundling.
  const openapiObj = JSON.parse(openapiRaw);

  return [
    '// Auto-generated from root llms.txt and openapi.json via `npm run sync:specs`.',
    '// Do not edit manually.',
    `export const LLMS_TXT = ${JSON.stringify(llmsTxt)};`,
    `export const OPENAPI_JSON = ${JSON.stringify(JSON.stringify(openapiObj, null, 2) + '\n')};`,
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
    console.error('src/specs.generated.js is out of sync with root llms.txt / openapi.json. Run `npm run sync:specs`.');
    process.exit(1);
  }
  console.log('Discovery specs are in sync.');
} else {
  writeFileSync(OUT_PATH, expected, 'utf8');
  console.log('Synced src/specs.generated.js from root llms.txt and openapi.json.');
}
