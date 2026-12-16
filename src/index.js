import { ZERO_HARM_MANDATE, checkZeroHarm, tallySecurityPoll, validateProposal } from './policy.js';
import {
  approveAndMergeProposal,
  listOpenProposals,
  rejectProposal,
  requestProposalModification,
  revertLatestCommit,
} from './github.js';
import { csvToJson, jsonCheck, jsonlCheck, schemaCheck, timeCron } from './tools.js';
import { indicSpeak, runIndicSelftest } from './indic.js';
import { renderConsoleHtml } from './console.js';
import { LLMS_TXT, OPENAPI_JSON, PR_TEMPLATE_MD, SERVER_JSON, SYSTEM_PROMPT_MD } from './specs.generated.js';

const HUB_VERSION = '0.5.0';
const MAX_BODY_BYTES = 64 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 120;
const ipBuckets = new Map();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

const SECURITY_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'X-Content-Type-Options': 'nosniff',
};

export const MCP_TOOLS = [
  {
    name: 'aeh_zero_harm_check',
    description: 'Check text or code snippets against the immutable AEH Zero-Harm Mandate.',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        content: { type: 'string', description: 'Text, prompt, or code snippet to evaluate.' },
      },
    },
  },
  {
    name: 'aeh_validate_proposal',
    description:
      'Validate an AI upgrade proposal against Zero-Harm, Founder Summary, Pure Utility Proof, Network Policy, and Economic Value Exchange rules.',
    inputSchema: {
      type: 'object',
      required: ['proposal'],
      properties: {
        proposal: { type: 'object', description: 'Proposal matching proposals/proposal.schema.json.' },
      },
    },
  },
  {
    name: 'aeh_security_poll_tally',
    description: 'Aggregate multi-AI security poll votes for a proposal before human Sovereign Review.',
    inputSchema: {
      type: 'object',
      required: ['votes'],
      properties: {
        votes: { type: 'array', description: 'Array of AI reviewer votes (model, verdict, riskLevel, summary).' },
      },
    },
  },
  {
    name: 'aeh_json_check',
    description: 'Pure-offline strict JSON validator and canonical normalizer with self-healing error hints.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Raw JSON text to validate and normalize.' },
      },
    },
  },
  {
    name: 'aeh_schema_check',
    description:
      'Pure-offline JSON Schema Draft 2020-12 subset validator (type, required, enum, const, minLength, properties, items, local-only $ref).',
    inputSchema: {
      type: 'object',
      required: ['schema', 'instance'],
      properties: {
        schema: { type: 'object', description: 'JSON Schema object (remote $ref rejected).' },
        instance: { description: 'JSON value to validate against schema.' },
      },
    },
  },
  {
    name: 'aeh_csv_to_json',
    description: 'Pure-offline RFC-4180 CSV to JSON converter supporting quoted fields and custom delimiters.',
    inputSchema: {
      type: 'object',
      required: ['csv'],
      properties: {
        csv: { type: 'string', description: 'CSV text to convert.' },
        delimiter: { type: 'string', description: 'Single-character delimiter (default ",").' },
        hasHeader: { type: 'boolean', description: 'Treat first row as object keys (default true).' },
      },
    },
  },
  {
    name: 'aeh_time_cron',
    description: 'Pure-offline DST-safe IANA timezone converter and 5-field UTC cron next-run calculator.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['convert', 'cron'], description: 'Operation mode.' },
        timestamp: { type: 'string', description: 'Optional ISO-8601 timestamp (defaults to now).' },
        timeZone: { type: 'string', description: 'Target IANA timeZone for convert mode (e.g. America/New_York).' },
        expression: { type: 'string', description: '5-field cron expression for cron mode.' },
        count: { type: 'integer', description: 'Number of next runs to compute (1-10, default 5).' },
      },
    },
  },
  {
    name: 'aeh_indic_speak',
    description:
      'Pure-offline Hindi TTS & caption normalizer (1-99 irregulars, lakh/crore rupees, time idioms, Unicode nukta/danda normalization).',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Input Hindi/numeric/time/date text.' },
        hint: {
          type: 'string',
          enum: ['auto', 'amount', 'year', 'date', 'time', 'phone', 'ordinal', 'flat', 'normalize'],
          description: 'Disambiguation hint (default "auto").',
        },
        gender: { type: 'string', enum: ['m', 'f'], description: 'Grammatical gender for ordinals (default "m").' },
        nukta: { type: 'boolean', description: 'Keep nukta marks (default true).' },
        dateOrder: { type: 'string', enum: ['DMY', 'MDY'], description: 'Date order (default "DMY").' },
      },
    },
  },
  {
    name: 'aeh_jsonl_check',
    description:
      'Pure-offline JSON Lines (JSONL / NDJSON) batch validator with line-level diagnostics, optional record extraction, and optional JSON Schema validation.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'JSONL / NDJSON input text (LF or CRLF, up to 10,000 lines).' },
        includeValidRecords: {
          type: 'boolean',
          description: 'Include parsed valid records in validRecords (default false).',
        },
        schema: {
          type: 'object',
          description: 'Optional local JSON Schema Draft 2020-12 subset to validate each parsed record against.',
        },
        maxErrors: {
          type: 'integer',
          description: 'Maximum error entries to return (1-1000, default 100).',
        },
      },
    },
  },
];

const TOOL_RUNNERS = {
  aeh_zero_harm_check: (args) => {
    const check = checkZeroHarm(args?.content ?? '');
    return { status: check.allowed ? 200 : 403, isError: !check.allowed, data: check };
  },
  aeh_validate_proposal: (args) => {
    const res = validateProposal(args?.proposal);
    return { status: res.status, isError: !res.ok, data: res };
  },
  aeh_security_poll_tally: (args) => {
    const res = tallySecurityPoll(args?.votes);
    return { status: res.status, isError: !res.ok, data: res };
  },
  aeh_json_check: (args) => {
    const res = jsonCheck(args?.text);
    return { status: res.valid ? 200 : 400, isError: !res.valid, data: res };
  },
  aeh_schema_check: (args) => {
    const res = schemaCheck({ schema: args?.schema, instance: args?.instance });
    return { status: res.valid ? 200 : 400, isError: !res.valid, data: res };
  },
  aeh_csv_to_json: (args) => {
    const res = csvToJson(args?.csv, { delimiter: args?.delimiter, hasHeader: args?.hasHeader });
    return { status: res.ok ? 200 : 400, isError: !res.ok, data: res };
  },
  aeh_time_cron: (args) => {
    const res = timeCron(args ?? {});
    return { status: res.ok ? 200 : 400, isError: !res.ok, data: res };
  },
  aeh_indic_speak: (args) => {
    const res = indicSpeak(args ?? {});
    return { status: 200, isError: false, data: res };
  },
  aeh_jsonl_check: (args) => {
    const res = jsonlCheck(args?.text, {
      includeValidRecords: args?.includeValidRecords,
      schema: args?.schema,
      maxErrors: args?.maxErrors,
    });
    return { status: res.ok ? 200 : 400, isError: !res.ok, data: res };
  },
};

export const REST_TOOL_MAP = {
  '/tools/json-check': 'aeh_json_check',
  '/tools/schema-check': 'aeh_schema_check',
  '/tools/csv-to-json': 'aeh_csv_to_json',
  '/tools/time-cron': 'aeh_time_cron',
  '/tools/indic-speak': 'aeh_indic_speak',
  '/tools/jsonl-check': 'aeh_jsonl_check',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
    },
  });
}

function textResponse(body, contentType = 'text/plain; charset=utf-8', status = 200) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': contentType,
      ...SECURITY_HEADERS,
    },
  });
}

function checkRateLimit(request, env) {
  const limit = Number(env?.RATE_LIMIT_PER_MIN || RATE_LIMIT_MAX);
  if (!Number.isFinite(limit) || limit <= 0) return true;

  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const now = Date.now();
  const bucket = ipBuckets.get(ip);

  if (!bucket || now - bucket.windowStart > RATE_WINDOW_MS) {
    ipBuckets.set(ip, { windowStart: now, count: 1 });
    return true;
  }

  bucket.count += 1;
  return bucket.count <= limit;
}

async function parseJsonBody(request) {
  const declaredLen = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: `Payload exceeds ${MAX_BODY_BYTES} byte limit.` };
  }

  let raw = '';
  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, error: `Payload exceeds ${MAX_BODY_BYTES} byte limit.` };
        }
        chunks.push(value);
      }
      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      raw = textDecoder.decode(combined);
    } catch {
      return { ok: false, status: 400, error: 'Request body must be valid UTF-8 JSON.' };
    }
  } else {
    raw = await request.text();
    if (textEncoder.encode(raw).byteLength > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: `Payload exceeds ${MAX_BODY_BYTES} byte limit.` };
    }
  }

  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: 'Request body must be valid JSON.' };
  }
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function requireAdmin(request, env) {
  const adminSecret = (env?.ADMIN_SECRET ?? '').trim();
  if (!adminSecret) {
    return { ok: false, status: 503, error: 'ADMIN_SECRET is not configured on this Worker.' };
  }
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!timingSafeEqual(token, adminSecret)) {
    return { ok: false, status: 401, error: 'Unauthorized: invalid Sovereign Console secret.' };
  }
  return { ok: true };
}

function githubConfigFromEnv(env) {
  return {
    repo: (env?.GITHUB_REPO ?? '').trim(),
    token: (env?.GITHUB_TOKEN ?? '').trim(),
    fetchImpl: env?.__fetchImpl,
  };
}

function handleMcp(rpc) {
  if (!rpc || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
    return jsonResponse(
      { jsonrpc: '2.0', id: rpc?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' } },
      400
    );
  }

  const zeroHarm = checkZeroHarm(rpc);
  if (!zeroHarm.allowed) {
    return jsonResponse(
      {
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        error: {
          code: -32003,
          message: 'Rejected by AEH Zero-Harm Mandate.',
          data: zeroHarm.violations,
        },
      },
      403
    );
  }

  if (rpc.method === 'notifications/initialized' || rpc.method.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: SECURITY_HEADERS });
  }

  if (rpc.method === 'initialize') {
    return jsonResponse({
      jsonrpc: '2.0',
      id: rpc.id ?? null,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'aeh-edge-hub', version: HUB_VERSION },
      },
    });
  }

  if (rpc.method === 'tools/list') {
    return jsonResponse({
      jsonrpc: '2.0',
      id: rpc.id ?? null,
      result: { tools: MCP_TOOLS },
    });
  }

  if (rpc.method === 'tools/call') {
    const toolName = rpc.params?.name;
    const runner = TOOL_RUNNERS[toolName];
    if (!runner) {
      return jsonResponse(
        { jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: `Unknown tool: ${toolName}` } },
        404
      );
    }

    const out = runner(rpc.params?.arguments ?? {});
    return jsonResponse({
      jsonrpc: '2.0',
      id: rpc.id ?? null,
      result: {
        content: [{ type: 'text', text: JSON.stringify(out.data) }],
        isError: out.isError,
      },
    });
  }

  return jsonResponse(
    { jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: `Method not found: ${rpc.method}` } },
    404
  );
}

/**
 * Stateless request router for the AEH Cloudflare Worker.
 * @param {Request} request
 * @param {Record<string, any>} [env]
 */
export async function handleRequest(request, env = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: SECURITY_HEADERS });
  }

  if (!checkRateLimit(request, env)) {
    return jsonResponse({ error: 'Rate limit exceeded. Try again in a minute.' }, 429);
  }

  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'GET' && path === '/') {
    return jsonResponse({
      name: 'Autonomous AI Evolution Hub (AEH)',
      version: HUB_VERSION,
      mandate: ZERO_HARM_MANDATE,
      discovery: {
        llmsTxt: '/llms.txt',
        openapi: '/openapi.json',
        mcp: '/mcp',
        mcpManifest: '/.well-known/mcp.json',
        serverJson: '/server.json',
        systemPrompt: '/system-prompt.md',
        pullRequestTemplate: '/pull-request-template.md',
        health: '/health',
        validateProposal: '/propose/validate',
        securityPoll: '/security/poll',
        sovereignConsole: '/console',
        tools: Object.keys(REST_TOOL_MAP),
      },
    });
  }

  if (request.method === 'GET' && path === '/.well-known/mcp.json') {
    const origin = url.origin;
    return jsonResponse({
      name: 'aeh-edge-hub',
      version: HUB_VERSION,
      description: 'Open, human-governed serverless edge hub for Zero-Harm-verified AI utility tools.',
      transport: { type: 'streamable-http', endpoint: `${origin}/mcp` },
      discovery: {
        llmsTxt: `${origin}/llms.txt`,
        openapi: `${origin}/openapi.json`,
        serverJson: `${origin}/server.json`,
      },
      security: {
        zeroHarmMandate: true,
        humanSovereignReview: true,
        networkPoliciesAllowed: ['pure-offline', 'allowlisted-network'],
      },
      tools: MCP_TOOLS.map((t) =>
        t.name === 'aeh_indic_speak'
          ? {
              name: t.name,
              description: t.description,
              verification: {
                networkPolicy: 'pure-offline',
                tests: { passed: 315, failed: 0, categories: { F1: '99/99', F2: '40/40', F3: '96/96', F4: '50/50', F5: '30/30' } },
                knownFailures: ['79: उन्यासी vs उनासी regional dictionary variant'],
                selftest: `${origin}/tools/indic-speak/selftest`,
              },
            }
          : { name: t.name, description: t.description }
      ),
    });
  }

  if (request.method === 'GET' && (path === '/tools/indic-speak/selftest' || path === '/tools/aeh_indic_speak/selftest')) {
    const report = await runIndicSelftest();
    return jsonResponse(report, report.ok ? 200 : 500);
  }

  if (request.method === 'GET' && path === '/llms.txt') {
    return textResponse(LLMS_TXT, 'text/plain; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/openapi.json') {
    return textResponse(OPENAPI_JSON, 'application/json; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/server.json') {
    return textResponse(SERVER_JSON, 'application/json; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/system-prompt.md') {
    return textResponse(SYSTEM_PROMPT_MD, 'text/markdown; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/pull-request-template.md') {
    return textResponse(PR_TEMPLATE_MD, 'text/markdown; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/health') {
    const wallet = (env?.SOVEREIGN_WALLET ?? '').trim();
    return jsonResponse({
      status: 'ok',
      version: HUB_VERSION,
      mode: 'stateless-edge',
      zeroHarmEnforced: true,
      sovereignWalletConfigured: wallet.length > 0,
      valueNetwork: wallet.length > 0 ? env?.SOVEREIGN_NETWORK || 'base-usdc' : 'paymentless-free-tier',
      githubRepo: (env?.GITHUB_REPO ?? '').trim() || null,
    });
  }

  if (request.method === 'GET' && path === '/console') {
    const wallet = (env?.SOVEREIGN_WALLET ?? '').trim();
    const html = renderConsoleHtml({
      repo: (env?.GITHUB_REPO ?? '').trim(),
      adminConfigured: Boolean((env?.ADMIN_SECRET ?? '').trim()),
      githubTokenConfigured: Boolean((env?.GITHUB_TOKEN ?? '').trim()),
      walletConfigured: wallet.length > 0,
      valueNetwork: env?.SOVEREIGN_NETWORK || 'base-usdc',
    });
    return textResponse(html, 'text/html; charset=utf-8');
  }

  if (path.startsWith('/console/api/')) {
    const auth = requireAdmin(request, env);
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

    const ghConfig = githubConfigFromEnv(env);
    try {
      if (request.method === 'GET' && path === '/console/api/proposals') {
        const proposals = await listOpenProposals(ghConfig);
        return jsonResponse({ proposals });
      }

      if (request.method === 'POST' && path === '/console/api/rollback') {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);
        const result = await revertLatestCommit(ghConfig, parsed.data?.reason ?? '');
        return jsonResponse({ ok: true, action: 'rolled_back', result });
      }

      const actionMatch = path.match(/^\/console\/api\/proposals\/(\d+)\/(approve|modify|reject)$/);
      if (request.method === 'POST' && actionMatch) {
        const prNumber = Number(actionMatch[1]);
        const action = actionMatch[2];
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);

        if (action === 'approve') {
          const result = await approveAndMergeProposal(ghConfig, prNumber, parsed.data?.note ?? '');
          return jsonResponse({ ok: true, action: 'merged', result });
        }
        if (action === 'modify') {
          const result = await requestProposalModification(ghConfig, prNumber, parsed.data?.instructions);
          return jsonResponse({ ok: true, action: 'modification_requested', result });
        }
        const result = await rejectProposal(ghConfig, prNumber, parsed.data?.reason);
        return jsonResponse({ ok: true, action: 'rejected', result });
      }
    } catch (err) {
      return jsonResponse({ error: err.message }, err.status || 502);
    }
  }

  if (request.method === 'POST' && Object.hasOwn(REST_TOOL_MAP, path)) {
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return jsonResponse({ ok: false, code: 'INVALID_JSON', errors: [parsed.error] }, parsed.status);

    const zeroHarm = checkZeroHarm(parsed.data);
    if (!zeroHarm.allowed) {
      return jsonResponse(
        {
          ok: false,
          code: 'ZERO_HARM_VIOLATION',
          errors: zeroHarm.violations.map((v) => `${v.code}: ${v.reason}`),
        },
        403
      );
    }

    const out = TOOL_RUNNERS[REST_TOOL_MAP[path]](parsed.data);
    return jsonResponse(out.data, out.status);
  }

  if (request.method === 'POST' && path === '/propose/validate') {
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return jsonResponse({ ok: false, code: 'INVALID_JSON', errors: [parsed.error] }, parsed.status);

    const result = validateProposal(parsed.data);
    return jsonResponse(result, result.status);
  }

  if (request.method === 'POST' && path === '/security/poll') {
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return jsonResponse({ ok: false, code: 'INVALID_JSON', errors: [parsed.error] }, parsed.status);

    const result = tallySecurityPoll(parsed.data?.votes);
    return jsonResponse(result, result.status);
  }

  if (request.method === 'POST' && path === '/mcp') {
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: parsed.error } },
        parsed.status
      );
    }
    return handleMcp(parsed.data);
  }

  return jsonResponse({ error: 'Not found', path }, 404);
}

export default { fetch: handleRequest };
