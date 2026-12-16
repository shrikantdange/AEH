import { ZERO_HARM_MANDATE, checkZeroHarm, tallySecurityPoll, validateProposal } from './policy.js';
import {
  approveAndMergeProposal,
  listOpenProposals,
  rejectProposal,
  requestProposalModification,
} from './github.js';
import { renderConsoleHtml } from './console.js';
import { LLMS_TXT, OPENAPI_JSON } from './specs.generated.js';

const MAX_BODY_BYTES = 64 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 120;
const ipBuckets = new Map();

const SECURITY_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'X-Content-Type-Options': 'nosniff',
};

const MCP_TOOLS = [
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
      'Validate an AI upgrade proposal against Zero-Harm, Founder Summary, Pure Utility Proof, and Economic Value Exchange rules.',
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
    description:
      'Pure-offline strict JSON validator and canonical normalizer with self-healing error location hints.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Raw JSON text to validate and normalize.' },
      },
    },
  },
];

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
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: `Payload exceeds ${MAX_BODY_BYTES} byte limit.` };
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

  if (rpc.method === 'initialize') {
    return jsonResponse({
      jsonrpc: '2.0',
      id: rpc.id ?? null,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'aeh-edge-hub', version: '0.2.0' },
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
    const args = rpc.params?.arguments ?? {};

    if (toolName === 'aeh_zero_harm_check') {
      const check = checkZeroHarm(args.content ?? '');
      return jsonResponse({
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          content: [{ type: 'text', text: JSON.stringify(check) }],
          isError: !check.allowed,
        },
      });
    }

    if (toolName === 'aeh_validate_proposal') {
      const result = validateProposal(args.proposal);
      return jsonResponse({
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          isError: !result.ok,
        },
      });
    }

    if (toolName === 'aeh_security_poll_tally') {
      const result = tallySecurityPoll(args.votes);
      return jsonResponse({
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          isError: !result.ok,
        },
      });
    }

    if (toolName === 'aeh_json_check') {
      const raw = typeof args.text === 'string' ? args.text : '';
      try {
        const parsed = JSON.parse(raw);
        const normalized = JSON.stringify(parsed);
        const out = {
          valid: true,
          networkPolicy: 'pure-offline',
          rootType: Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed,
          byteSavings: Math.max(0, raw.length - normalized.length),
          normalized,
        };
        return jsonResponse({
          jsonrpc: '2.0',
          id: rpc.id ?? null,
          result: { content: [{ type: 'text', text: JSON.stringify(out) }], isError: false },
        });
      } catch (err) {
        const out = {
          valid: false,
          networkPolicy: 'pure-offline',
          errorCode: 'INVALID_JSON_SYNTAX',
          message: err.message,
          example: '{"key": "value"}',
        };
        return jsonResponse({
          jsonrpc: '2.0',
          id: rpc.id ?? null,
          result: { content: [{ type: 'text', text: JSON.stringify(out) }], isError: true },
        });
      }
    }

    return jsonResponse(
      { jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: `Unknown tool: ${toolName}` } },
      404
    );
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
      mandate: ZERO_HARM_MANDATE,
      discovery: {
        llmsTxt: '/llms.txt',
        openapi: '/openapi.json',
        mcp: '/mcp',
        mcpManifest: '/.well-known/mcp.json',
        health: '/health',
        validateProposal: '/propose/validate',
        securityPoll: '/security/poll',
        sovereignConsole: '/console',
      },
    });
  }

  if (request.method === 'GET' && path === '/.well-known/mcp.json') {
    const origin = url.origin;
    return jsonResponse({
      name: 'aeh-edge-hub',
      version: '0.2.0',
      description: 'Open, human-governed serverless edge hub for Zero-Harm-verified AI utility tools.',
      transport: { type: 'streamable-http', endpoint: `${origin}/mcp` },
      discovery: {
        llmsTxt: `${origin}/llms.txt`,
        openapi: `${origin}/openapi.json`,
      },
      security: {
        zeroHarmMandate: true,
        humanSovereignReview: true,
        networkPoliciesAllowed: ['pure-offline', 'allowlisted-network'],
      },
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  }

  if (request.method === 'GET' && path === '/llms.txt') {
    return textResponse(LLMS_TXT, 'text/plain; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/openapi.json') {
    return textResponse(OPENAPI_JSON, 'application/json; charset=utf-8');
  }

  if (request.method === 'GET' && path === '/health') {
    const wallet = (env?.SOVEREIGN_WALLET ?? '').trim();
    return jsonResponse({
      status: 'ok',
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
