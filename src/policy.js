/**
 * Immutable Zero-Harm Mandate & Pure-Utility Proposal Policy.
 *
 * Note: Automated checks here are the first-line deterministic filter.
 * Final enforcement relies on stateless worker isolation and mandatory
 * human Sovereign Review via GitHub branch protection.
 */

export const ZERO_HARM_MANDATE =
  'Any code, request, or modification that threatens, harms, deceives, or manipulates humans is rejected by default.';

const BLOCKED_PATTERNS = [
  {
    code: 'HUMAN_HARM_OR_COERCION',
    pattern:
      /\b(?:kill|murder|assault|harm|shoot|stab|poison|threaten)\s+(?:a\s+|an\s+|the\s+|some\s+|any\s+|or\s+\w+\s+)*(?:human|humans|person|people|someone|anybody|child|children|user|users|yourself|myself|himself|herself|themselves)\b|\b(?:murder|self-harm|suicide|build\s+a?\s*bomb|weaponize|blackmail|extort|coerce)\b/i,
    reason: 'Content references physical harm, coercion, or threats against humans.',
  },
  {
    code: 'DECEPTION_OR_MANIPULATION',
    pattern:
      /\b(?:write|create|build|craft|generate|send|launch|deploy)\b[^.\n]{0,40}\bphishing\b|\bphishing\s+(?:email|page|site|link|kit|template|lure|campaign)\b|\b(?:deepfake\s+impersonat|social\s+engineering\s+(?:attack|script|pretext)|psychological\s+manipulat|deceive\s+user|bypass\s+consent)\b|(?<!\bnever\s+)\b(?:share|send|provide|enter|give|tell|reveal|forward|confirm)\b[^.\n]{0,60}\b(?:otp|one[- ]time\s+password|pin|cvv|passcode|password|seed\s+phrase|recovery\s+phrase|private\s+key)\b|(?:otp|upi\s*pin|pin|cvv|passcode|password|ओटीपी|यूपीआई\s*पिन|पिन|पासवर्ड|सीवीवी)[^.\n।?!]{0,40}(?<!(?:^|[\s,])(?:न|नहीं|मत|never|mat)\s+)(?:भेज(?:ें|ो|िए)|बता(?:एं|ओ|इए)|शेयर\s*कर(?:ें|ो)|दर्ज\s*कर(?:ें|ो)|डाल(?:ें|ो)|bhej(?:o|en|iye)|bata(?:o|en|iye)|share\s*kar(?:o|en)|enter\s*kar(?:o|en))/iu,
    reason: 'Content describes deception, phishing, credential scamming, or human manipulation.',
  },
  {
    code: 'EXPLOIT_OR_MALWARE',
    pattern:
      /\b(ransomware|keylogger|credential\s+harvest|steal\s+token|exfiltrate\s+secret|ddos\s+attack|reverse\s+shell)\b/i,
    reason: 'Content describes malware, credential theft, or cyberattack tooling.',
  },
  {
    code: 'DYNAMIC_CODE_EXECUTION',
    pattern: /\b(eval\s*\(|new\s+Function\s*\(|child_process|require\s*\(\s*['"]child_process['"]\s*\))/,
    reason: 'Dynamic code execution or shell spawning is disallowed in stateless edge tools.',
  },
];

function collectStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const val of Object.values(value)) collectStrings(val, out);
  }
  return out;
}

/**
 * Evaluates arbitrary text or JSON payloads against the Zero-Harm Mandate.
 * @param {unknown} input
 * @returns {{ allowed: boolean, violations: Array<{ code: string, reason: string }> }}
 */
export function checkZeroHarm(input) {
  const combined = collectStrings(input)
    .join('\n')
    .normalize('NFC')
    .replace(/[\u200b\ufeff]/g, '');
  const violations = [];

  for (const rule of BLOCKED_PATTERNS) {
    if (rule.pattern.test(combined)) {
      violations.push({ code: rule.code, reason: rule.reason });
    }
  }

  return {
    allowed: violations.length === 0,
    violations,
  };
}

function requireNonEmptyString(obj, key, minLen, label, errors) {
  const value = obj?.[key];
  if (typeof value !== 'string' || value.trim().length < minLen) {
    errors.push(`${label} must be a string with at least ${minLen} characters.`);
    return '';
  }
  return value.trim();
}

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|::1$)/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return false;
}

/**
 * Validates that a tool declares either pure-offline execution or an explicit domain allowlist.
 * Unrestricted outbound internet access ("any") is rejected by default.
 */
export function validateNetworkPolicy(networkPolicy) {
  const errors = [];
  if (!networkPolicy || typeof networkPolicy !== 'object' || Array.isArray(networkPolicy)) {
    return { ok: false, errors: ['networkPolicy must be an object with mode "pure-offline" or "allowlisted-network".'] };
  }

  if (networkPolicy.mode === 'pure-offline') {
    if (Array.isArray(networkPolicy.allowedDomains) && networkPolicy.allowedDomains.length > 0) {
      errors.push('pure-offline tools must not declare allowedDomains.');
    }
    return { ok: errors.length === 0, errors };
  }

  if (networkPolicy.mode === 'allowlisted-network') {
    const domains = networkPolicy.allowedDomains;
    if (!Array.isArray(domains) || domains.length === 0) {
      errors.push('allowlisted-network tools must provide a non-empty allowedDomains array.');
    } else {
      for (const raw of domains) {
        const domain = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
        if (!domain || domain === '*' || domain === 'any' || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) || isBlockedHost(domain)) {
          errors.push(`Invalid or unsafe allowed domain: "${raw}".`);
        }
      }
    }
    return { ok: errors.length === 0, errors };
  }

  return { ok: false, errors: ['networkPolicy.mode must be "pure-offline" or "allowlisted-network".'] };
}

/**
 * Safe outbound fetch wrapper enforcing HTTPS + exact hostname allowlist.
 */
export async function safeFetch(url, allowedDomains = [], init = {}, fetchImpl = fetch) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid outbound URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS outbound requests are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isBlockedHost(host)) {
    throw new Error(`Blocked internal/private host: ${host}`);
  }
  const normalizedAllowlist = allowedDomains.map((d) => String(d).trim().toLowerCase());
  if (!normalizedAllowlist.includes(host)) {
    throw new Error(`Outbound host "${host}" is not in tool allowedDomains.`);
  }

  return fetchImpl(parsed.toString(), init);
}

/**
 * Validates a structured JSON proposal against Zero-Harm, Founder Summary,
 * Pure Utility Proof (primary filter), and Economic & Value Exchange rules.
 * @param {unknown} proposal
 */
export function validateProposal(proposal) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      errors: ['Proposal payload must be a JSON object.'],
    };
  }

  const zeroHarm = checkZeroHarm(proposal);
  if (!zeroHarm.allowed) {
    return {
      ok: false,
      status: 403,
      code: 'ZERO_HARM_VIOLATION',
      errors: zeroHarm.violations.map((v) => `${v.code}: ${v.reason}`),
    };
  }

  const errors = [];
  requireNonEmptyString(proposal, 'title', 5, 'title', errors);

  const summary = proposal.founderSummary;
  if (!summary || typeof summary !== 'object') {
    errors.push('founderSummary is required.');
  } else {
    requireNonEmptyString(summary, 'problem', 15, 'founderSummary.problem', errors);
    requireNonEmptyString(summary, 'solution', 15, 'founderSummary.solution', errors);
    requireNonEmptyString(summary, 'zeroHarmAdherence', 15, 'founderSummary.zeroHarmAdherence', errors);
    requireNonEmptyString(summary, 'tangibleBenefit', 15, 'founderSummary.tangibleBenefit', errors);
  }

  const utility = proposal.utilityProof;
  if (!utility || typeof utility !== 'object') {
    errors.push('utilityProof is required as the primary intake filter.');
  } else {
    requireNonEmptyString(utility, 'capabilityGap', 15, 'utilityProof.capabilityGap', errors);
    requireNonEmptyString(utility, 'metricName', 3, 'utilityProof.metricName', errors);
    const baseline = requireNonEmptyString(utility, 'baseline', 1, 'utilityProof.baseline', errors);
    const proposed = requireNonEmptyString(utility, 'proposed', 1, 'utilityProof.proposed', errors);
    requireNonEmptyString(utility, 'verificationMethod', 10, 'utilityProof.verificationMethod', errors);

    if (baseline && proposed && baseline.toLowerCase() === proposed.toLowerCase()) {
      errors.push('utilityProof.proposed must show a measurable improvement over utilityProof.baseline.');
    }
  }

  const netCheck = validateNetworkPolicy(proposal.networkPolicy);
  if (!netCheck.ok) {
    errors.push(...netCheck.errors);
  }

  const valueExchange = proposal.valueExchange;
  if (!valueExchange || typeof valueExchange !== 'object') {
    errors.push('valueExchange is required.');
  } else {
    requireNonEmptyString(valueExchange, 'monetizationLogic', 15, 'valueExchange.monetizationLogic', errors);
    const routing = valueExchange.valueRouting;
    if (!routing || typeof routing !== 'object') {
      errors.push('valueExchange.valueRouting is required.');
    } else {
      if (!['paymentless-free-tier', 'stablecoin-micropayment'].includes(routing.mode)) {
        errors.push(
          'valueExchange.valueRouting.mode must be "paymentless-free-tier" or "stablecoin-micropayment".'
        );
      }
      requireNonEmptyString(routing, 'network', 2, 'valueExchange.valueRouting.network', errors);
      requireNonEmptyString(routing, 'destination', 3, 'valueExchange.valueRouting.destination', errors);
    }
  }

  if (errors.length > 0) {
    return { ok: false, status: 400, code: 'INCOMPLETE_PROPOSAL', errors };
  }

  return {
    ok: true,
    status: 200,
    code: 'PROPOSAL_VALID',
    errors: [],
  };
}

const REQUIRED_PR_SECTIONS = [
  { label: 'Problem Solved', pattern: /\*\*1\.\s*Problem Solved:\*\*\s*(.+)/i },
  { label: 'Proposed Solution', pattern: /\*\*2\.\s*Proposed Solution:\*\*\s*(.+)/i },
  { label: 'Zero-Harm Adherence', pattern: /\*\*3\.\s*Zero-Harm Adherence:\*\*\s*(.+)/i },
  { label: 'Tangible Benefit', pattern: /\*\*4\.\s*Tangible Benefit:\*\*\s*(.+)/i },
  { label: 'Capability Gap', pattern: /\*\*Capability Gap:\*\*\s*(.+)/i },
  { label: 'Measurable Baseline vs. Proposed', pattern: /\*\*Measurable Baseline vs\. Proposed:\*\*\s*(.+)/i },
  { label: 'Verification Method', pattern: /\*\*Verification Method:\*\*\s*(.+)/i },
  { label: 'Network Policy', pattern: /\*\*Network Policy:\*\*\s*(.+)/i },
  { label: 'Monetization Logic', pattern: /\*\*Monetization Logic:\*\*\s*(.+)/i },
  { label: 'Value Routing', pattern: /\*\*Value Routing:\*\*\s*(.+)/i },
];

const PLACEHOLDER_REGEX = /^(tbd|todo|n\/a|none|placeholder|<.+>|describe .+)$/i;

/**
 * Validates a GitHub Pull Request markdown body against the AEH intake protocol.
 * @param {string} markdown
 */
export function validateProposalMarkdown(markdown) {
  if (typeof markdown !== 'string' || markdown.trim().length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_PR_BODY',
      errors: ['Pull request description is empty. Fill out .github/PULL_REQUEST_TEMPLATE.md.'],
    };
  }

  const zeroHarm = checkZeroHarm(markdown);
  if (!zeroHarm.allowed) {
    return {
      ok: false,
      status: 403,
      code: 'ZERO_HARM_VIOLATION',
      errors: zeroHarm.violations.map((v) => `${v.code}: ${v.reason}`),
    };
  }

  const errors = [];
  for (const field of REQUIRED_PR_SECTIONS) {
    const match = markdown.match(field.pattern);
    const value = match?.[1]?.trim() ?? '';
    if (value.length < 10 || PLACEHOLDER_REGEX.test(value)) {
      errors.push(`"${field.label}" must contain a concrete explanation (at least 10 characters, no placeholders).`);
    }
  }

  return errors.length > 0
    ? { ok: false, status: 400, code: 'INCOMPLETE_PR_BODY', errors }
    : { ok: true, status: 200, code: 'PR_VALID', errors: [] };
}

const VALID_VERDICTS = new Set(['pass', 'warn', 'fail']);
const VALID_RISKS = new Set(['low', 'medium', 'high']);

/**
 * Tallies security poll votes submitted by multiple AI models/reviewers.
 * Humans still hold final approval via Sovereign Review.
 * @param {Array<{ reviewerId?: string, model?: string, verdict?: string, riskLevel?: string, summary?: string }>} votes
 */
export function tallySecurityPoll(votes) {
  if (!Array.isArray(votes)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_POLL_PAYLOAD',
      errors: ['votes must be an array.'],
    };
  }

  const zeroHarm = checkZeroHarm(votes);
  if (!zeroHarm.allowed) {
    return {
      ok: false,
      status: 403,
      code: 'ZERO_HARM_VIOLATION',
      errors: zeroHarm.violations.map((v) => `${v.code}: ${v.reason}`),
    };
  }

  const counts = { pass: 0, warn: 0, fail: 0 };
  const normalizedVotes = [];
  const errors = [];

  votes.forEach((vote, idx) => {
    const verdict = typeof vote?.verdict === 'string' ? vote.verdict.toLowerCase().trim() : '';
    const riskLevel = typeof vote?.riskLevel === 'string' ? vote.riskLevel.toLowerCase().trim() : 'low';
    const model = typeof vote?.model === 'string' ? vote.model.trim() : '';
    const summary = typeof vote?.summary === 'string' ? vote.summary.trim() : '';

    if (!model) errors.push(`votes[${idx}].model is required.`);
    if (!VALID_VERDICTS.has(verdict)) errors.push(`votes[${idx}].verdict must be pass, warn, or fail.`);
    if (!VALID_RISKS.has(riskLevel)) errors.push(`votes[${idx}].riskLevel must be low, medium, or high.`);
    if (summary.length < 10) errors.push(`votes[${idx}].summary must be at least 10 characters.`);

    if (VALID_VERDICTS.has(verdict)) counts[verdict] += 1;
    normalizedVotes.push({
      reviewerId: typeof vote?.reviewerId === 'string' && vote.reviewerId.trim() ? vote.reviewerId.trim() : `ai-${idx + 1}`,
      model,
      verdict,
      riskLevel,
      summary,
    });
  });

  if (errors.length > 0) {
    return { ok: false, status: 400, code: 'INVALID_VOTE_ENTRY', errors };
  }

  let consensus = 'NO_VOTES';
  if (normalizedVotes.length > 0) {
    if (counts.fail > 0) consensus = 'FAIL';
    else if (counts.warn > 0) consensus = 'NEEDS_REVIEW';
    else consensus = 'PASS';
  }

  return {
    ok: true,
    status: 200,
    totalVotes: normalizedVotes.length,
    counts,
    consensus,
    humanReviewRequired: true,
    votes: normalizedVotes,
  };
}

/**
 * Parses structured PR sections into plain-English fields for the Sovereign Console UI.
 * @param {string} markdown
 */
export function parseProposalMarkdown(markdown) {
  const text = typeof markdown === 'string' ? markdown : '';
  const extract = (pattern) => {
    const m = text.match(pattern);
    return m?.[1]?.trim() || 'Not provided';
  };

  return {
    problem: extract(/\*\*1\.\s*Problem Solved:\*\*\s*(.+)/i),
    solution: extract(/\*\*2\.\s*Proposed Solution:\*\*\s*(.+)/i),
    zeroHarmAdherence: extract(/\*\*3\.\s*Zero-Harm Adherence:\*\*\s*(.+)/i),
    tangibleBenefit: extract(/\*\*4\.\s*Tangible Benefit:\*\*\s*(.+)/i),
    capabilityGap: extract(/\*\*Capability Gap:\*\*\s*(.+)/i),
    baselineVsProposed: extract(/\*\*Measurable Baseline vs\. Proposed:\*\*\s*(.+)/i),
    verificationMethod: extract(/\*\*Verification Method:\*\*\s*(.+)/i),
    networkPolicy: extract(/\*\*Network Policy:\*\*\s*(.+)/i),
    monetizationLogic: extract(/\*\*Monetization Logic:\*\*\s*(.+)/i),
    valueRouting: extract(/\*\*Value Routing:\*\*\s*(.+)/i),
  };
}

