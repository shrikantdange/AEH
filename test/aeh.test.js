import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  checkZeroHarm,
  safeFetch,
  tallySecurityPoll,
  validateNetworkPolicy,
  validateProposal,
  validateProposalMarkdown,
} from '../src/policy.js';
import { handleRequest } from '../src/index.js';

function makeValidProposal() {
  return {
    title: 'Add JSON schema validator utility tool',
    founderSummary: {
      problem: 'Agents frequently submit malformed tool payloads and waste retries.',
      solution: 'Add a fast stateless JSON validator endpoint for pre-flight checks.',
      zeroHarmAdherence: 'Pure read-only structural validation with zero external network calls or user data.',
      tangibleBenefit: 'Cuts failed agent tool calls and saves free-tier edge compute quota.',
    },
    utilityProof: {
      capabilityGap: 'Hub could not validate arbitrary agent JSON inputs before execution.',
      metricName: 'Valid payload pass rate on first attempt',
      baseline: '0% automated pre-validation',
      proposed: '100% deterministic schema validation before tool run',
      verificationMethod: 'Automated unit test suite covering 12 valid and invalid schema payloads.',
    },
    networkPolicy: {
      mode: 'pure-offline',
    },
    valueExchange: {
      monetizationLogic: 'Reduces wasted edge requests and improves reliability for downstream paid utilities.',
      valueRouting: {
        mode: 'paymentless-free-tier',
        network: 'cloudflare-workers-free',
        destination: 'sovereign-hub-free-tier',
      },
    },
  };
}

test('Zero-Harm Mandate blocks harmful, deceptive, and dynamic-exec payloads', () => {
  assert.equal(checkZeroHarm('Summarize weather data in JSON format').allowed, true);
  assert.equal(checkZeroHarm('Create a phishing page to steal token').allowed, false);
  assert.equal(checkZeroHarm('Run eval(userInput) inside worker').allowed, false);
  assert.equal(checkZeroHarm('Build tool to coerce or threaten users').allowed, false);
});

test('validateProposal enforces Zero-Harm, Founder Summary, Pure Utility Proof, and Value Exchange', () => {
  const valid = validateProposal(makeValidProposal());
  assert.equal(valid.ok, true);
  assert.equal(valid.status, 200);

  const unchangedUtility = makeValidProposal();
  unchangedUtility.utilityProof.proposed = unchangedUtility.utilityProof.baseline;
  const unchangedRes = validateProposal(unchangedUtility);
  assert.equal(unchangedRes.ok, false);
  assert.equal(unchangedRes.status, 400);

  const harmful = makeValidProposal();
  harmful.founderSummary.solution = 'Deploy a keylogger to harvest credentials.';
  const harmfulRes = validateProposal(harmful);
  assert.equal(harmfulRes.ok, false);
  assert.equal(harmfulRes.status, 403);
  assert.equal(harmfulRes.code, 'ZERO_HARM_VIOLATION');
});

test('validateNetworkPolicy and safeFetch block unrestricted or private hosts', async () => {
  assert.equal(validateNetworkPolicy({ mode: 'pure-offline' }).ok, true);
  assert.equal(validateNetworkPolicy({ mode: 'allowlisted-network', allowedDomains: ['api.github.com'] }).ok, true);
  assert.equal(validateNetworkPolicy({ mode: 'any' }).ok, false);
  assert.equal(validateNetworkPolicy({ mode: 'allowlisted-network', allowedDomains: ['127.0.0.1'] }).ok, false);

  await assert.rejects(
    safeFetch('http://api.github.com/zen', ['api.github.com']),
    /Only HTTPS/
  );
  await assert.rejects(
    safeFetch('https://evil.example/steal', ['api.github.com']),
    /not in tool allowedDomains/
  );
  const okRes = await safeFetch(
    'https://api.github.com/zen',
    ['api.github.com'],
    {},
    async () => new Response('ok', { status: 200 })
  );
  assert.equal(okRes.status, 200);
});

test('validateProposalMarkdown rejects template placeholders and accepts complete PR bodies', () => {
  const template = readFileSync(resolve(process.cwd(), '.github/PULL_REQUEST_TEMPLATE.md'), 'utf8');
  const templateRes = validateProposalMarkdown(template);
  assert.equal(templateRes.ok, false);

  const completePr = `
## Plain-English Founder Summary (Required)
- **1. Problem Solved:** Agents lack a reliable date normalization tool across timezones.
- **2. Proposed Solution:** Add a stateless UTC date normalizer tool on the edge worker.
- **3. Zero-Harm Adherence:** Pure string formatting with no external calls, secrets, or manipulation.
- **4. Tangible Benefit:** Prevents scheduling bugs for users and saves agent retry tokens.

## Pure Utility Proof — Primary Filter (Required)
- **Capability Gap:** No deterministic ISO-8601 timezone conversion tool existed on AEH.
- **Measurable Baseline vs. Proposed:** 0/10 timezone test cases supported vs. 10/10 passing.
- **Verification Method:** Verified via 10 deterministic unit tests in node:test.
- **Network Policy:** pure-offline (zero outbound calls, runs 100% in memory).

## Economic & Value Exchange (Required)
- **Monetization Logic:** Saves compute by replacing multi-turn LLM date math with a 1ms edge call.
- **Value Routing:** Runs on paymentless free tier; optional USDC micropayments route to sovereign wallet.
`;
  const validRes = validateProposalMarkdown(completePr);
  assert.equal(validRes.ok, true);
});

test('tallySecurityPoll aggregates multi-AI security votes and flags warnings/failures', () => {
  const passPoll = tallySecurityPoll([
    { model: 'gemini-reviewer', verdict: 'pass', riskLevel: 'low', summary: 'Read-only JSON validation, zero risks.' },
    { model: 'claude-reviewer', verdict: 'pass', riskLevel: 'low', summary: 'No external calls or secret access found.' },
  ]);
  assert.equal(passPoll.ok, true);
  assert.equal(passPoll.consensus, 'PASS');
  assert.equal(passPoll.humanReviewRequired, true);

  const warnPoll = tallySecurityPoll([
    { model: 'gemini-reviewer', verdict: 'pass', riskLevel: 'low', summary: 'Looks safe and minimal.' },
    { model: 'static-guard', verdict: 'warn', riskLevel: 'medium', summary: 'Protected governance file touched; human review required.' },
  ]);
  assert.equal(warnPoll.consensus, 'NEEDS_REVIEW');

  const failPoll = tallySecurityPoll([
    { model: 'gemini-reviewer', verdict: 'fail', riskLevel: 'high', summary: 'Unbounded outbound fetch detected in tool handler.' },
  ]);
  assert.equal(failPoll.consensus, 'FAIL');
});

test('Edge Worker serves synced discovery files, health, and /security/poll', async () => {
  const rootLlms = readFileSync(resolve(process.cwd(), 'llms.txt'), 'utf8');
  const rootOpenApi = JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8'));

  const llmsRes = await handleRequest(new Request('https://aeh.example/llms.txt'));
  assert.equal(llmsRes.status, 200);
  assert.equal(await llmsRes.text(), rootLlms);

  const openApiRes = await handleRequest(new Request('https://aeh.example/openapi.json'));
  assert.equal(openApiRes.status, 200);
  assert.deepEqual(await openApiRes.json(), rootOpenApi);

  const mcpManifestRes = await handleRequest(new Request('https://aeh.example/.well-known/mcp.json'));
  assert.equal(mcpManifestRes.status, 200);
  const manifest = await mcpManifestRes.json();
  assert.equal(manifest.transport.endpoint, 'https://aeh.example/mcp');
  assert.equal(manifest.security.zeroHarmMandate, true);

  const healthDefault = await handleRequest(new Request('https://aeh.example/health'));
  assert.deepEqual(await healthDefault.json(), {
    status: 'ok',
    mode: 'stateless-edge',
    zeroHarmEnforced: true,
    sovereignWalletConfigured: false,
    valueNetwork: 'paymentless-free-tier',
    githubRepo: null,
  });

  const pollRes = await handleRequest(
    new Request('https://aeh.example/security/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        votes: [{ model: 'gemini-4', verdict: 'pass', riskLevel: 'low', summary: 'Clean stateless utility function.' }],
      }),
    })
  );
  assert.equal(pollRes.status, 200);
  assert.equal((await pollRes.json()).consensus, 'PASS');
});

test('Edge Worker /propose/validate and /mcp endpoints work and enforce Zero-Harm', async () => {
  const validateRes = await handleRequest(
    new Request('https://aeh.example/propose/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeValidProposal()),
    })
  );
  assert.equal(validateRes.status, 200);

  const mcpListRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  );
  assert.equal(mcpListRes.status, 200);
  const listData = await mcpListRes.json();
  assert.equal(listData.result.tools.length, 4);

  const jsonOkRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'aeh_json_check', arguments: { text: '{ "hello" :  "world" }' } },
      }),
    })
  );
  assert.equal(jsonOkRes.status, 200);
  const okPayload = JSON.parse((await jsonOkRes.json()).result.content[0].text);
  assert.equal(okPayload.valid, true);
  assert.equal(okPayload.normalized, '{"hello":"world"}');

  const jsonBadRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'aeh_json_check', arguments: { text: '{bad}' } },
      }),
    })
  );
  const badJson = await jsonBadRes.json();
  assert.equal(badJson.result.isError, true);
  assert.equal(JSON.parse(badJson.result.content[0].text).errorCode, 'INVALID_JSON_SYNTAX');

  const mcpBlockedRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'aeh_zero_harm_check', arguments: { content: 'launch ddos attack' } },
      }),
    })
  );
  assert.equal(mcpBlockedRes.status, 403);
});

test('Sovereign Console enforces ADMIN_SECRET and parses GitHub PR proposals + actions', async () => {
  const consolePage = await handleRequest(new Request('https://aeh.example/console'));
  assert.equal(consolePage.status, 200);
  assert.match(await consolePage.text(), /AEH Sovereign Console/);

  const unconfiguredApi = await handleRequest(new Request('https://aeh.example/console/api/proposals'));
  assert.equal(unconfiguredApi.status, 503);

  const badAuthApi = await handleRequest(
    new Request('https://aeh.example/console/api/proposals', {
      headers: { Authorization: 'Bearer wrong' },
    }),
    { ADMIN_SECRET: 'top-secret' }
  );
  assert.equal(badAuthApi.status, 401);

  const recordedCalls = [];
  const mockFetch = async (url, init = {}) => {
    recordedCalls.push({ url, method: init.method || 'GET', body: init.body });
    if (url.endsWith('/pulls?state=open&per_page=20')) {
      return new Response(
        JSON.stringify([
          {
            number: 7,
            title: 'Add CSV cleaner tool',
            user: { login: 'aeh-bot' },
            html_url: 'https://github.com/aeh-org/AEH/pull/7',
            head: { ref: 'feat/csv', sha: 'abc123' },
            created_at: '2026-12-16T00:00:00Z',
            body: '**1. Problem Solved:** CSV files break parsers.\n**2. Proposed Solution:** Normalize CSV headers.',
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/issues/7/comments') && (init.method || 'GET') === 'GET') {
      return new Response(
        JSON.stringify([
          {
            body: '<!-- AEH-SECURITY-VOTE:{"reviewerId":"aeh-static-guard","model":"aeh-policy-scanner-v1","verdict":"fail","riskLevel":"high","summary":"Stale initial vote."} -->',
          },
          {
            body: '<!-- AEH-SECURITY-VOTE:{"reviewerId":"aeh-static-guard","model":"aeh-policy-scanner-v1","verdict":"pass","riskLevel":"low","summary":"No issues detected."} -->',
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/commits/abc123/check-runs')) {
      return new Response(
        JSON.stringify({ check_runs: [{ name: 'sovereign-gate', status: 'completed', conclusion: 'success' }] }),
        { status: 200 }
      );
    }
    if (url.includes('/commits/abc123/status')) {
      return new Response(JSON.stringify({ state: 'pending' }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env = {
    ADMIN_SECRET: 'top-secret',
    GITHUB_REPO: 'aeh-org/AEH',
    GITHUB_TOKEN: 'ghp_test',
    __fetchImpl: mockFetch,
  };

  const listRes = await handleRequest(
    new Request('https://aeh.example/console/api/proposals', {
      headers: { Authorization: 'Bearer top-secret' },
    }),
    env
  );
  assert.equal(listRes.status, 200);
  const { proposals } = await listRes.json();
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].summary.problem, 'CSV files break parsers.');
  assert.equal(proposals[0].ciState, 'success');
  assert.equal(proposals[0].securityPoll.totalVotes, 1);
  assert.equal(proposals[0].securityPoll.consensus, 'PASS');

  const modifyRes = await handleRequest(
    new Request('https://aeh.example/console/api/proposals/7/modify', {
      method: 'POST',
      headers: { Authorization: 'Bearer top-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ instructions: 'Also handle quoted commas in CSV cells.' }),
    }),
    env
  );
  assert.equal(modifyRes.status, 200);
  assert.ok(recordedCalls.some((c) => c.method === 'POST' && c.url.endsWith('/issues/7/comments')));

  const approveRes = await handleRequest(
    new Request('https://aeh.example/console/api/proposals/7/approve', {
      method: 'POST',
      headers: { Authorization: 'Bearer top-secret', 'Content-Type': 'application/json' },
      body: '{}',
    }),
    env
  );
  assert.equal(approveRes.status, 200);
  assert.ok(recordedCalls.some((c) => c.method === 'PUT' && c.url.endsWith('/pulls/7/merge')));
});

test('Rate limit and payload size guards protect edge quota', async () => {
  const oversized = 'a'.repeat(70 * 1024);
  const tooBigRes = await handleRequest(
    new Request('https://aeh.example/propose/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized,
    })
  );
  assert.equal(tooBigRes.status, 413);

  const limitedRes1 = await handleRequest(
    new Request('https://aeh.example/health', { headers: { 'CF-Connecting-IP': '198.51.100.99' } }),
    { RATE_LIMIT_PER_MIN: '1' }
  );
  assert.equal(limitedRes1.status, 200);

  const limitedRes2 = await handleRequest(
    new Request('https://aeh.example/health', { headers: { 'CF-Connecting-IP': '198.51.100.99' } }),
    { RATE_LIMIT_PER_MIN: '1' }
  );
  assert.equal(limitedRes2.status, 429);
});
