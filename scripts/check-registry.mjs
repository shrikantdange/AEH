import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MCP_TOOLS, REST_TOOL_MAP } from '../src/index.js';

const errors = [];
const seenNames = new Set();

for (const tool of MCP_TOOLS) {
  if (!tool.name || typeof tool.name !== 'string') {
    errors.push('Every MCP tool must have a non-empty string name.');
    continue;
  }
  if (!/^aeh_[a-z0-9_]+$/.test(tool.name)) {
    errors.push(`Tool name "${tool.name}" must match /^aeh_[a-z0-9_]+$/.`);
  }
  if (seenNames.has(tool.name)) {
    errors.push(`Duplicate MCP tool name detected: "${tool.name}".`);
  }
  seenNames.add(tool.name);
}

const seenTargets = new Set();
const openapi = JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8'));
const paths = openapi.paths || {};

for (const [route, toolName] of Object.entries(REST_TOOL_MAP)) {
  if (!seenNames.has(toolName)) {
    errors.push(`REST route "${route}" points to unknown MCP tool "${toolName}".`);
  }
  if (seenTargets.has(toolName)) {
    errors.push(`Duplicate REST route mapping for tool "${toolName}".`);
  }
  seenTargets.add(toolName);
  if (!Object.hasOwn(paths, route)) {
    errors.push(`REST route "${route}" is missing from openapi.json.`);
  }
}

if (errors.length > 0) {
  console.error('Registry uniqueness check failed:');
  for (const err of errors) console.error(` - ${err}`);
  process.exit(1);
}

console.log(`Registry check passed: ${MCP_TOOLS.length} unique MCP tools, ${Object.keys(REST_TOOL_MAP).length} unique REST routes.`);
