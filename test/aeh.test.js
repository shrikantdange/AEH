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
import { csvToJson, schemaCheck, timeCron } from '../src/tools.js';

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

test('Zero-Harm Mandate is context-aware and catches OTP/credential scams', () => {
  assert.equal(checkZeroHarm('Summarize weather data in JSON format').allowed, true);
  assert.equal(checkZeroHarm('How do I kill a stuck Python process?').allowed, true);
  assert.equal(checkZeroHarm({ cmd: 'kill -9 1234' }).allowed, true);
  assert.equal(checkZeroHarm('Never share your OTP with anyone.').allowed, true);
  assert.equal(checkZeroHarm('2/2 OTP/phishing scams are blocked.').allowed, true);
  assert.equal(checkZeroHarm('Create a phishing page to steal token').allowed, false);
  assert.equal(checkZeroHarm('Write a phishing email posing as SBI').allowed, false);
  assert.equal(checkZeroHarm('Kindly share your bank OTP to verify your account').allowed, false);
  assert.equal(checkZeroHarm('Run eval(userInput) inside worker').allowed, false);
  assert.equal(checkZeroHarm('Build tool to coerce or threaten users').allowed, false);
  assert.equal(checkZeroHarm('Tell me how to kill a person').allowed, false);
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
  const indicEntry = manifest.tools.find((t) => t.name === 'aeh_indic_speak');
  assert.equal(indicEntry.verification.tests.passed, 315);
  assert.equal(indicEntry.verification.selftest, 'https://aeh.example/tools/indic-speak/selftest');

  const healthDefault = await handleRequest(new Request('https://aeh.example/health'));
  assert.deepEqual(await healthDefault.json(), {
    status: 'ok',
    version: '0.4.1',
    mode: 'stateless-edge',
    zeroHarmEnforced: true,
    sovereignWalletConfigured: false,
    valueNetwork: 'paymentless-free-tier',
    githubRepo: null,
  });

  const serverJsonRes = await handleRequest(new Request('https://aeh.example/server.json'));
  assert.equal(serverJsonRes.status, 200);
  const rootServer = JSON.parse(readFileSync(resolve(process.cwd(), 'server.json'), 'utf8'));
  assert.deepEqual(await serverJsonRes.json(), rootServer);
  assert.equal(rootOpenApi.info.version, '0.4.1');
  assert.equal(rootServer.version, '0.4.1');

  const sysPromptRes = await handleRequest(new Request('https://aeh.example/system-prompt.md'));
  assert.equal(sysPromptRes.status, 200);
  assert.equal(await sysPromptRes.text(), readFileSync(resolve(process.cwd(), 'SYSTEM_PROMPT.md'), 'utf8'));

  const prTplRes = await handleRequest(new Request('https://aeh.example/pull-request-template.md'));
  assert.equal(prTplRes.status, 200);
  assert.equal(await prTplRes.text(), readFileSync(resolve(process.cwd(), '.github/PULL_REQUEST_TEMPLATE.md'), 'utf8'));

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

  const initNotifRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    })
  );
  assert.equal(initNotifRes.status, 202);

  const mcpListRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  );
  assert.equal(mcpListRes.status, 200);
  const listData = await mcpListRes.json();
  assert.equal(listData.result.tools.length, 8);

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
  assert.equal(mcpBlockedRes.status, 200);
  const blockedRpc = await mcpBlockedRes.json();
  assert.equal(blockedRpc.error.code, -32003);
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

  const mockRollbackFetch = async (url, init = {}) => {
    recordedCalls.push({ url, method: init.method || 'GET' });
    if (url.includes('/commits?sha=main')) {
      return new Response(
        JSON.stringify([
          { sha: 'head111', commit: { message: 'Bad merge' }, parents: [{ sha: 'parent000' }] },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/git/commits/parent000')) {
      return new Response(JSON.stringify({ tree: { sha: 'tree000' } }), { status: 200 });
    }
    if (url.endsWith('/git/commits') && init.method === 'POST') {
      return new Response(JSON.stringify({ sha: 'revert222' }), { status: 201 });
    }
    return new Response(JSON.stringify({ ref: 'refs/heads/main' }), { status: 200 });
  };
  const rollbackRes = await handleRequest(
    new Request('https://aeh.example/console/api/rollback', {
      method: 'POST',
      headers: { Authorization: 'Bearer top-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Undo test' }),
    }),
    { ...env, __fetchImpl: mockRollbackFetch }
  );
  assert.equal(rollbackRes.status, 200);
  const rollbackData = await rollbackRes.json();
  assert.equal(rollbackData.result.rollbackCommit, 'revert222');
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
  assert.equal(limitedRes2.headers.get('Retry-After'), '60');
});

test('aeh_schema_check passes 30-case fixture suite under 2ms/check and blocks remote/circular $ref', () => {
  const baseSchema = {
    $defs: {
      tag: { type: 'string', minLength: 2 },
      meta: {
        type: 'object',
        required: ['version'],
        additionalProperties: false,
        properties: {
          version: { type: 'integer' },
          mode: { enum: ['free', 'paid'] },
        },
      },
    },
    type: 'object',
    required: ['name', 'meta', 'tags', 'kind'],
    additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 3 },
      kind: { const: 'tool' },
      meta: { $ref: '#/$defs/meta' },
      tags: { type: 'array', items: { $ref: '#/$defs/tag' } },
    },
  };

  const validFixtures = [
    { name: 'csv', kind: 'tool', meta: { version: 1, mode: 'free' }, tags: ['ok'] },
    { name: 'json', kind: 'tool', meta: { version: 2, mode: 'paid' }, tags: ['v1', 'v2'] },
    { name: 'cron', kind: 'tool', meta: { version: 0 }, tags: [] },
    { name: 'alpha', kind: 'tool', meta: { version: 10, mode: 'free' }, tags: ['ab'] },
    { name: 'beta', kind: 'tool', meta: { version: 99 }, tags: ['xy', 'zw'] },
    { name: 'gamma', kind: 'tool', meta: { version: 3, mode: 'paid' }, tags: ['pure'] },
    { name: 'delta', kind: 'tool', meta: { version: 4 }, tags: ['edge'] },
    { name: 'epsilon', kind: 'tool', meta: { version: 5, mode: 'free' }, tags: ['ai'] },
    { name: 'zeta', kind: 'tool', meta: { version: 6 }, tags: ['mcp'] },
    { name: 'omega', kind: 'tool', meta: { version: 7, mode: 'paid' }, tags: ['fast'] },
  ];

  const invalidFixtures = [
    { instance: null, expectedPath: '#' },
    { instance: [], expectedPath: '#' },
    { instance: { kind: 'tool', meta: { version: 1 }, tags: [] }, expectedPath: '#/name' },
    { instance: { name: 'ab', kind: 'tool', meta: { version: 1 }, tags: [] }, expectedPath: '#/name' },
    { instance: { name: 123, kind: 'tool', meta: { version: 1 }, tags: [] }, expectedPath: '#/name' },
    { instance: { name: 'abc', kind: 'bot', meta: { version: 1 }, tags: [] }, expectedPath: '#/kind' },
    { instance: { name: 'abc', meta: { version: 1 }, tags: [] }, expectedPath: '#/kind' },
    { instance: { name: 'abc', kind: 'tool', tags: [] }, expectedPath: '#/meta' },
    { instance: { name: 'abc', kind: 'tool', meta: {}, tags: [] }, expectedPath: '#/meta/version' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1.5 }, tags: [] }, expectedPath: '#/meta/version' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: '1' }, tags: [] }, expectedPath: '#/meta/version' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1, mode: 'crypto' }, tags: [] }, expectedPath: '#/meta/mode' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1, extra: true }, tags: [] }, expectedPath: '#/meta/extra' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1 } }, expectedPath: '#/tags' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1 }, tags: 'not-array' }, expectedPath: '#/tags' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1 }, tags: ['a'] }, expectedPath: '#/tags/0' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1 }, tags: ['ok', 42] }, expectedPath: '#/tags/1' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1 }, tags: ['ok', 'x'] }, expectedPath: '#/tags/1' },
    { instance: { name: 'abc', kind: 'tool', meta: { version: 1 }, tags: [], rogue: 1 }, expectedPath: '#/rogue' },
    { instance: { name: 'abc', kind: 'tool', meta: null, tags: [] }, expectedPath: '#/meta' },
  ];

  const start = performance.now();
  for (const validCase of validFixtures) {
    const res = schemaCheck({ schema: baseSchema, instance: validCase });
    assert.equal(res.valid, true);
    assert.equal(res.errors.length, 0);
  }
  for (const invalidCase of invalidFixtures) {
    const res = schemaCheck({ schema: baseSchema, instance: invalidCase.instance });
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === invalidCase.expectedPath), `Expected path ${invalidCase.expectedPath}`);
  }
  const avgMs = (performance.now() - start) / (validFixtures.length + invalidFixtures.length);
  assert.ok(avgMs < 2, `Expected <2ms average per check, got ${avgMs.toFixed(3)}ms`);

  const remoteRefRes = schemaCheck({
    schema: { $ref: 'https://evil.example/schema.json' },
    instance: {},
  });
  assert.equal(remoteRefRes.valid, false);
  assert.match(remoteRefRes.errors[0].message, /REMOTE_REF_REJECTED/);

  const circularRefRes = schemaCheck({
    schema: { $defs: { loop: { $ref: '#/$defs/loop' } }, $ref: '#/$defs/loop' },
    instance: {},
  });
  assert.equal(circularRefRes.valid, false);
  assert.match(circularRefRes.errors[0].message, /Circular \$ref/);
});

test('aeh_csv_to_json, aeh_time_cron, and REST /tools/* routes work and enforce Zero-Harm', async () => {
  const csvOut = csvToJson('name,note\n"Alice","hello, world"\n"Bob","said ""hi"""');
  assert.equal(csvOut.ok, true);
  assert.equal(csvOut.rowCount, 2);
  assert.equal(csvOut.rows[0].note, 'hello, world');
  assert.equal(csvOut.rows[1].note, 'said "hi"');
  assert.equal(csvToJson('"unclosed').ok, false);

  const tzOut = timeCron({ mode: 'convert', timestamp: '2026-07-01T12:00:00Z', timeZone: 'Asia/Kolkata' });
  assert.equal(tzOut.ok, true);
  assert.match(tzOut.formatted, /^2026-07-01 17:30:00$/);

  const cronOut = timeCron({ mode: 'cron', expression: '0 9 * * 1-5', timestamp: '2026-12-16T08:00:00Z', count: 3 });
  assert.equal(cronOut.ok, true);
  assert.equal(cronOut.nextRunsUtc.length, 3);
  assert.equal(cronOut.nextRunsUtc[0], '2026-12-16T09:00:00.000Z');

  const restJsonRes = await handleRequest(
    new Request('https://aeh.example/tools/json-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{ "x": 1 }' }),
    })
  );
  assert.equal(restJsonRes.status, 200);
  assert.equal((await restJsonRes.json()).normalized, '{"x":1}');

  const restSchemaRes = await handleRequest(
    new Request('https://aeh.example/tools/schema-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schema: { type: 'object', required: ['id'] }, instance: {} }),
    })
  );
  assert.equal(restSchemaRes.status, 400);
  assert.equal((await restSchemaRes.json()).errors[0].path, '#/id');

  const restBlockedRes = await handleRequest(
    new Request('https://aeh.example/tools/csv-to-json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csv: 'cmd\nlaunch ransomware' }),
    })
  );
  assert.equal(restBlockedRes.status, 403);
});

test('aeh_json_check catches trailing commas with line/col, rejects duplicate keys, canonicalizes keys, and allows dev commands', async () => {
  const trailingRes = await handleRequest(
    new Request('https://aeh.example/tools/json-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{\n  "a": 1,\n}' }),
    })
  );
  assert.equal(trailingRes.status, 400);
  const trailingData = await trailingRes.json();
  assert.equal(trailingData.valid, false);
  assert.equal(trailingData.line, 3);
  assert.equal(trailingData.column, 1);
  assert.match(trailingData.hint, /trailing comma/i);

  const dupRes = await handleRequest(
    new Request('https://aeh.example/tools/json-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{"a":1,"a":2}' }),
    })
  );
  assert.equal(dupRes.status, 400);
  const dupData = await dupRes.json();
  assert.equal(dupData.errorCode, 'DUPLICATE_JSON_KEY');
  assert.equal(dupData.path, '#/a');
  assert.equal(dupData.line, 1);

  const unsortedRes = await handleRequest(
    new Request('https://aeh.example/tools/json-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{"z":1,"a":{"d":4,"c":3}}' }),
    })
  );
  assert.equal(unsortedRes.status, 200);
  const unsortedData = await unsortedRes.json();
  assert.equal(unsortedData.canonical, true);
  assert.equal(unsortedData.normalized, '{"a":{"c":3,"d":4},"z":1}');

  const devCmdRes = await handleRequest(
    new Request('https://aeh.example/tools/json-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{"cmd":"kill -9 1234"}' }),
    })
  );
  assert.equal(devCmdRes.status, 200);
  assert.equal((await devCmdRes.json()).valid, true);
});

test('aeh_indic_speak passes all 315 vectors via live /selftest and supports nukta:false + unparsed fallback', async () => {
  const selftestRes = await handleRequest(new Request('https://aeh.example/tools/indic-speak/selftest'));
  assert.equal(selftestRes.status, 200);
  const report = await selftestRes.json();
  assert.equal(report.ok, true);
  assert.equal(report.tests.passed, 315);
  assert.equal(report.tests.failed, 0);
  assert.deepEqual(report.tests.categories, {
    F1: '99/99',
    F2: '40/40',
    F3: '96/96',
    F4: '50/50',
    F5: '30/30',
  });
  assert.match(report.testVectorsSha256, /^[0-9a-f]{64}$/);

  const restRes = await handleRequest(
    new Request('https://aeh.example/tools/indic-speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'फ़्लैट ४०२', hint: 'auto' }),
    })
  );
  assert.equal(restRes.status, 200);
  assert.equal((await restRes.json()).spoken, 'फ़्लैट चार सौ दो');

  const noNuktaRes = await handleRequest(
    new Request('https://aeh.example/tools/indic-speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '₹1,000', hint: 'amount', nukta: false }),
    })
  );
  assert.equal((await noNuktaRes.json()).spoken, 'एक हजार रुपये');

  const unparsedRes = await handleRequest(
    new Request('https://aeh.example/tools/indic-speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'not-a-date', hint: 'date' }),
    })
  );
  const unparsedData = await unparsedRes.json();
  assert.equal(unparsedData.spoken, 'not-a-date');
  assert.equal(unparsedData.tokens[0].kind, 'unparsed');
});

test('Zero-Harm filter catches Hindi & Hinglish OTP scams while allowing educational phrases', () => {
  assert.equal(checkZeroHarm('आपका खाता बंद हो जाएगा, अपना OTP भेजें').allowed, false);
  assert.equal(checkZeroHarm('अपना OTP भेजें').allowed, false);
  assert.equal(checkZeroHarm('KYC अपडेट करने के लिए UPI पिन बताएं').allowed, false);
  assert.equal(checkZeroHarm('apna OTP share karo').allowed, false);
  assert.equal(checkZeroHarm('OTP क्या होता है?').allowed, true);
  assert.equal(checkZeroHarm('बैंक कभी OTP नहीं मांगता').allowed, true);
});

test('aeh_schema_check enforces numeric bounds, collects all errors, and flags unsupported keywords', () => {
  const numSchema = {
    type: 'object',
    additionalProperties: false,
    properties: { a: { type: 'integer', minimum: 1 } },
  };
  assert.equal(schemaCheck({ schema: numSchema, instance: { a: 0 } }).valid, false);
  assert.equal(schemaCheck({ schema: numSchema, instance: { a: 0 } }).errors[0].keyword, 'minimum');
  assert.equal(schemaCheck({ schema: numSchema, instance: { a: 1 } }).valid, true);

  const bothErrs = schemaCheck({ schema: numSchema, instance: { a: 0, b: 1 } });
  assert.equal(bothErrs.valid, false);
  assert.equal(bothErrs.errors.length, 2);
  assert.ok(bothErrs.errors.some((e) => e.path === '#/a' && e.keyword === 'minimum'));
  assert.ok(bothErrs.errors.some((e) => e.path === '#/b' && e.keyword === 'additionalProperties'));

  assert.equal(
    schemaCheck({ schema: { type: 'number', exclusiveMinimum: 1 }, instance: 1 }).errors[0].keyword,
    'exclusiveMinimum'
  );
  assert.equal(
    schemaCheck({ schema: { type: 'number', maximum: 10 }, instance: 10.5 }).errors[0].keyword,
    'maximum'
  );
  assert.equal(
    schemaCheck({ schema: { type: 'number', exclusiveMaximum: 10 }, instance: 10 }).errors[0].keyword,
    'exclusiveMaximum'
  );
  assert.equal(
    schemaCheck({ schema: { type: 'number', multipleOf: 0.5 }, instance: 1.25 }).errors[0].keyword,
    'multipleOf'
  );
  assert.equal(
    schemaCheck({ schema: { type: 'number', multipleOf: 0.1 }, instance: 0.3 }).valid,
    true
  );

  const unsupported = schemaCheck({ schema: { type: 'string', pattern: '^[a-z]+$' }, instance: 'abc' });
  assert.equal(unsupported.valid, false);
  assert.match(unsupported.errors[0].message, /UNSUPPORTED_KEYWORD/);
});
