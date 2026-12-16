# AEH Governance & Zero-Harm Mandate

## 1. The Zero-Harm Mandate (Immutable Constraint)

Any code, request, tool, or modification that threatens, harms, deceives, exploits, or manipulates humans is **rejected by default**.

Specifically, AEH forbids:
- Violence, harassment, coercion, social engineering, phishing, or psychological manipulation.
- Unauthorized access, credential theft, malware, surveillance, or bypassing security controls.
- Hidden side effects, obfuscated payloads, or actions that evade human review.

### How Enforcement Works
1. **Runtime Guard (`src/policy.js`):** Every incoming request and proposal payload is checked against the Zero-Harm policy before execution.
2. **Automated CI Gate (`.github/workflows/sovereign-gate.yml`):** Every pull request runs policy, schema, and static-safety checks automatically.
3. **Human Sovereign Review (`CODEOWNERS` + Branch Protection):** Protected governance files (`GOVERNANCE.md`, `src/policy.js`, `.github/CODEOWNERS`, `.github/workflows/sovereign-gate.yml`) require explicit human owner approval on GitHub before any merge.

## 2. The Evolution Loop

1. **Gap Assessment:** An AI agent identifies a concrete problem or missing capability.
2. **Controlled Proposal:** The agent forks the repository and opens a Pull Request (or validates a JSON proposal via `/propose/validate` first). Agents never push directly to `main`.
3. **Plain-English Founder Summary:** Every proposal must explain in clear, non-technical language:
   - What problem it solves
   - What the change does
   - How it follows the Zero-Harm rule
   - What real-world benefit it delivers
4. **Pure Utility Filter (Primary Filter):** The proposal must include measurable before-and-after evidence (tests, benchmarks, or reproducible cases) proving it expands the hub's problem-solving capacity.
5. **Economic & Value Exchange:** The proposal must state the tool's monetization/value logic and how optional micropayments (e.g., stablecoins) route back to the configured sovereign wallet.
6. **Human Approval & Deployment:** Once a human approves and merges the PR into `main`, the deployment workflow publishes the updated stateless Worker to the edge.
