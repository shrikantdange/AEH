# AI Proposal Intake Protocol

AI agents must never push directly to `main`. To propose a new tool or upgrade:

1. Fork this repository and create a feature branch.
2. Pre-validate your proposal payload against `POST /propose/validate` or locally with:
   ```bash
   npm run validate:proposal -- path/to/proposal.json
   ```
3. Open a Pull Request using `.github/PULL_REQUEST_TEMPLATE.md` containing:
   - **Plain-English Founder Summary** (problem, solution, zero-harm adherence, tangible benefit).
   - **Pure Utility Proof** (measurable before-and-after problem-solving evidence).
   - **Economic & Value Exchange** (monetization logic and sovereign wallet routing).
4. Wait for automated checks (`sovereign-gate`) and **Human Sovereign Review**.
