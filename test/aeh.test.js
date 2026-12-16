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
import { csvToJson, jsonlCheck, schemaCheck, timeCron } from '../src/tools.js';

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
    version: '0.5.0',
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
  assert.equal(rootOpenApi.info.version, '0.5.0');
  assert.equal(rootServer.version, '0.5.0');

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
  assert.equal(listData.result.tools.length, 9);
  assert.ok(listData.result.tools.some((t) => t.name === 'aeh_jsonl_check'));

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

test('aeh_jsonl_check passes 30-case fixture matrix, supports schema/extraction, enforces limits, and works via REST + MCP', async () => {
  // 1-5: Valid JSON records (objects, arrays, primitives, nested, trailing newline)
  const validFixtures = [
    { name: 'single object', text: '{"id":1}', expectedLines: 1, expectedValid: 1 },
    { name: 'objects with trailing LF', text: '{"id":1}\n{"id":2}\n', expectedLines: 2, expectedValid: 2 },
    { name: 'arrays and primitives', text: '[1,2]\n"hello"\n42\ntrue\nnull', expectedLines: 5, expectedValid: 5 },
    { name: 'nested structures', text: '{"a":{"b":[1,2,3]}}\n{"x":[{"y":false}]}', expectedLines: 2, expectedValid: 2 },
    { name: 'whitespace padded lines', text: '  {"id":1}  \n\t{"id":2}\t\n', expectedLines: 2, expectedValid: 2 },
  ];
  for (const fx of validFixtures) {
    const res = jsonlCheck(fx.text);
    assert.equal(res.ok, true, fx.name);
    assert.equal(res.allValid, true, fx.name);
    assert.equal(res.totalLines, fx.expectedLines, fx.name);
    assert.equal(res.validCount, fx.expectedValid, fx.name);
    assert.equal(res.invalidCount, 0, fx.name);
    assert.equal(res.errors.length, 0, fx.name);
  }

  // 6-10: Invalid JSON syntax with exact line/column diagnostics
  const invalidFixtures = [
    { name: 'missing value', text: '{"id":1}\n{"id":2}\n{"id":}\n', line: 3, col: 7, code: 'INVALID_JSON_SYNTAX' },
    { name: 'trailing comma', text: '{"a":1}\n{"b":2,}', line: 2, col: 8, code: 'INVALID_JSON_SYNTAX' },
    { name: 'single quotes', text: "{'a':1}", line: 1, col: 2, code: 'INVALID_JSON_SYNTAX' },
    { name: 'trailing garbage', text: '{"a":1} extra', line: 1, col: 9, code: 'INVALID_JSON_SYNTAX' },
    { name: 'unterminated string', text: '{"a":1}\n{"a":"unclosed', line: 2, col: 6, code: 'INVALID_JSON_SYNTAX' },
  ];
  for (const fx of invalidFixtures) {
    const res = jsonlCheck(fx.text);
    assert.equal(res.ok, true, fx.name);
    assert.equal(res.allValid, false, fx.name);
    assert.equal(res.invalidCount, 1, fx.name);
    assert.equal(res.errors[0].line, fx.line, fx.name);
    assert.equal(res.errors[0].column, fx.col, fx.name);
    assert.equal(res.errors[0].errorCode, fx.code, fx.name);
  }

  // 11-14: Unicode & escaped characters
  const unicodeFixtures = [
    '{"text":"नमस्ते 🙏","escaped":"line1\\nline2"}\n{"emoji":"🚀"}',
    '{"quote":"said \\"hi\\"","slash":"a\\\\b"}',
    '{"u":"\\u0905\\u0041"}',
    '{"cjk":"日本語テスト","num":-0.25e+2}',
  ];
  for (const text of unicodeFixtures) {
    const res = jsonlCheck(text, { includeValidRecords: true });
    assert.equal(res.ok, true);
    assert.equal(res.allValid, true);
    assert.equal(res.validRecords.length, text.split('\n').length);
  }

  // 15-18: LF & CRLF handling
  const crlfRes = jsonlCheck('{"id":1}\r\n{"id":}\r\n{"id":3}\r\n', { includeValidRecords: true });
  assert.equal(crlfRes.totalLines, 3);
  assert.equal(crlfRes.validCount, 2);
  assert.equal(crlfRes.invalidCount, 1);
  assert.equal(crlfRes.errors[0].line, 2);
  assert.deepEqual(crlfRes.validRecords, [{ id: 1 }, { id: 3 }]);

  const mixedLineRes = jsonlCheck('{"a":1}\r\n{"b":2}\n{"c":3}');
  assert.equal(mixedLineRes.totalLines, 3);
  assert.equal(mixedLineRes.allValid, true);

  const crlfOnlyTrailing = jsonlCheck('{"a":1}\r\n');
  assert.equal(crlfOnlyTrailing.totalLines, 1);
  assert.equal(crlfOnlyTrailing.blankCount, 0);

  const lfEmbedded = jsonlCheck('{"a":1}\n{"b":}\n{"c":3}');
  assert.equal(lfEmbedded.errors[0].line, 2);

  // 19-21: Blank lines counted and skipped without shifting line numbers
  const blankMid = jsonlCheck('{"id":1}\n\n{"id":}\n   \n{"id":4}\n');
  assert.equal(blankMid.totalLines, 5);
  assert.equal(blankMid.recordCount, 3);
  assert.equal(blankMid.validCount, 2);
  assert.equal(blankMid.invalidCount, 1);
  assert.equal(blankMid.blankCount, 2);
  assert.equal(blankMid.errors[0].line, 3);

  const leadingBlank = jsonlCheck('\n{"id":1}');
  assert.equal(leadingBlank.totalLines, 2);
  assert.equal(leadingBlank.blankCount, 1);
  assert.equal(leadingBlank.validCount, 1);

  const trailingExtraBlank = jsonlCheck('{"id":1}\n\n');
  assert.equal(trailingExtraBlank.totalLines, 2);
  assert.equal(trailingExtraBlank.blankCount, 1);
  assert.equal(trailingExtraBlank.validCount, 1);

  // 22-23: Duplicate keys rejected
  const dupRoot = jsonlCheck('{"a":1,"a":2}');
  assert.equal(dupRoot.allValid, false);
  assert.equal(dupRoot.errors[0].errorCode, 'DUPLICATE_JSON_KEY');
  assert.equal(dupRoot.errors[0].path, '#/a');

  const dupNested = jsonlCheck('{"ok":true}\n{"x":{"k":1,"k":2}}');
  assert.equal(dupNested.errors[0].line, 2);
  assert.equal(dupNested.errors[0].errorCode, 'DUPLICATE_JSON_KEY');
  assert.equal(dupNested.errors[0].path, '#/x/k');

  // 24-26: Empty / non-string / invalid schema input rejected cleanly
  assert.equal(jsonlCheck('').errorCode, 'EMPTY_JSONL_INPUT');
  assert.equal(jsonlCheck('  \n\r\n  ').errorCode, 'EMPTY_JSONL_INPUT');
  assert.equal(jsonlCheck(null).errorCode, 'EMPTY_JSONL_INPUT');

  // 27-30: Limits, error capping, schema validation, and remote $ref blocking
  const overLineLimit = Array.from({ length: 10_001 }, () => '{}').join('\n');
  const limitRes = jsonlCheck(overLineLimit);
  assert.equal(limitRes.ok, false);
  assert.equal(limitRes.errorCode, 'JSONL_LINE_LIMIT_EXCEEDED');

  const tenThousand = Array.from({ length: 10_000 }, (_, i) => `{"id":${i}}`).join('\n');
  const startBench = performance.now();
  const benchRes = jsonlCheck(tenThousand);
  const elapsedMs = performance.now() - startBench;
  assert.equal(benchRes.ok, true);
  assert.equal(benchRes.validCount, 10_000);
  assert.ok(elapsedMs < 2000, `Expected 10,000-line check under 2000ms, got ${elapsedMs.toFixed(1)}ms`);

  const cappedErrors = jsonlCheck('{\n{\n{\n{\n{', { maxErrors: 2 });
  assert.equal(cappedErrors.invalidCount, 5);
  assert.equal(cappedErrors.errors.length, 2);
  assert.equal(cappedErrors.errorsTruncated, true);

  const schemaValidated = jsonlCheck('{"id":1}\n{"id":"bad"}\n{"id":3}', {
    includeValidRecords: true,
    schema: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
  });
  assert.equal(schemaValidated.ok, true);
  assert.equal(schemaValidated.allValid, false);
  assert.equal(schemaValidated.validCount, 2);
  assert.equal(schemaValidated.invalidCount, 1);
  assert.equal(schemaValidated.errors[0].line, 2);
  assert.equal(schemaValidated.errors[0].errorCode, 'SCHEMA_VALIDATION_FAILED');
  assert.deepEqual(schemaValidated.validRecords, [{ id: 1 }, { id: 3 }]);

  const remoteSchemaRes = jsonlCheck('{"id":1}', { schema: { $ref: 'https://evil.example/s.json' } });
  assert.equal(remoteSchemaRes.ok, false);
  assert.equal(remoteSchemaRes.errorCode, 'REMOTE_REF_REJECTED');

  // REST /tools/jsonl-check
  const restRes = await handleRequest(
    new Request('https://aeh.example/tools/jsonl-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{"id":1}\n{"id":2}\n{"id":}\n', includeValidRecords: true }),
    })
  );
  assert.equal(restRes.status, 200);
  const restData = await restRes.json();
  assert.equal(restData.ok, true);
  assert.equal(restData.allValid, false);
  assert.equal(restData.totalLines, 3);
  assert.equal(restData.validCount, 2);
  assert.equal(restData.invalidCount, 1);
  assert.equal(restData.errors[0].line, 3);
  assert.deepEqual(restData.validRecords, [{ id: 1 }, { id: 2 }]);

  // MCP tools/call
  const mcpRes = await handleRequest(
    new Request('https://aeh.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 42,
        method: 'tools/call',
        params: { name: 'aeh_jsonl_check', arguments: { text: '{"ok":true}\n' } },
      }),
    })
  );
  assert.equal(mcpRes.status, 200);
  const mcpData = await mcpRes.json();
  const parsedMcp = JSON.parse(mcpData.result.content[0].text);
  assert.equal(parsedMcp.allValid, true);
  assert.equal(parsedMcp.validCount, 1);

  // Zero-Harm enforcement
  const harmRes = await handleRequest(
    new Request('https://aeh.example/tools/jsonl-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '{"cmd":"launch ransomware"}' }),
    })
  );
  assert.equal(harmRes.status, 403);

  // UTF-8 byte-accurate 64 KB guard (30,000 3-byte chars = 90 KB > 64 KB, even though length < 64K)
  const multibyteBody = JSON.stringify({ text: 'अ'.repeat(30_000) });
  assert.ok(multibyteBody.length < 64 * 1024);
  const utf8TooBigRes = await handleRequest(
    new Request('https://aeh.example/tools/jsonl-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: multibyteBody,
    })
  );
  assert.equal(utf8TooBigRes.status, 413);

  // Streaming guard aborts early once cumulative bytes exceed 64 KB without buffering further chunks
  let chunksPulled = 0;
  let streamCanceled = false;
  const oversizedStream = new ReadableStream({
    pull(controller) {
      chunksPulled += 1;
      if (chunksPulled > 3) {
        throw new Error('Stream should have been canceled before pulling chunk 4');
      }
      controller.enqueue(new Uint8Array(32 * 1024));
    },
    cancel() {
      streamCanceled = true;
    },
  });
  const streamRes = await handleRequest(
    new Request('https://aeh.example/tools/jsonl-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      duplex: 'half',
      body: oversizedStream,
    })
  );
  assert.equal(streamRes.status, 413);
  assert.equal(streamCanceled, true);
  assert.equal(chunksPulled, 3);
});
