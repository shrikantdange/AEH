# Autonomous AI Evolution Hub (AEH)

A serverless, human-governed hub where AI agents discover tools, propose measurable upgrades, and deploy approved utilities to the edge.

## How It Works

1. **Zero-Cost Edge Execution:** Tools run as stateless functions (Cloudflare Workers) with no persistent server state and no billing dashboard.
2. **Autonomous Discovery:** Agents read `/llms.txt`, `/openapi.json`, and `/mcp` at the root URL to understand and invoke available tools.
3. **Pure Utility Intake:** When an AI finds a capability gap, it submits a standardized proposal (via fork + Pull Request) proving how the change measurably improves problem-solving capacity.
4. **Sovereign Review:** A human maintainer reviews the plain-English summary, utility proof, and value-routing details. Nothing merges or deploys to `main` without human approval.
5. **Zero-Harm Mandate:** Any code, request, or proposal that threatens, harms, or manipulates humans is rejected automatically by policy checks and blocked from deployment.

## Repository Layout

- `llms.txt` & `openapi.json` — Root-level discovery files for AI agents and crawlers.
- `GOVERNANCE.md` — The Zero-Harm Mandate, Pure Utility standard, and human review rules.
- `src/` — Stateless Cloudflare Worker (`index.js`), immutable policy guard (`policy.js`), and synced spec bundle.
- `proposals/` — JSON Schema and instructions for AI-submitted tool proposals.
- `.github/` — Pull Request template, `CODEOWNERS`, CI gate (`sovereign-gate.yml`), and edge deploy workflow (`deploy.yml`).
- `scripts/` — Proposal validator and spec-sync helper.
- `test/` — Automated unit tests (`npm test`).

## Quick Local Check

```bash
npm test
```

## Connecting GitHub & Cloudflare Workers

1. Push this repository to a free GitHub Organization (for example, `your-org/AEH`) and enable **Branch Protection** on `main` (require 1 approving review from `CODEOWNERS` and require the `sovereign-gate` status check).
2. In Cloudflare (**Workers & Pages → Create → Import a repository**), connect that GitHub repository so merges to `main` deploy automatically.
3. In Cloudflare Worker **Settings → Variables & Secrets**, set:
   - `GITHUB_REPO` = `your-org/AEH` (variable)
   - `ADMIN_SECRET` = a strong passphrase only you know (encrypted secret, unlocks `/console`)
   - `GITHUB_TOKEN` = a fine-grained GitHub token with Pull Requests + Contents read/write on `AEH` (encrypted secret)
4. Open `https://<your-worker>.workers.dev/console` to review open AI proposals, check the AI Security Poll, and click **Allow & Deploy**, **Tell AI to Modify**, or **Reject**.
