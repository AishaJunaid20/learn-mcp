# Step 00 — Readiness Check

## Environment

| Tool | Installed Version | Status |
|---|---|---|
| Node.js | v26.14.0 | PASS |
| npm | 11.21.3 | PASS |
| Git | 2.52.0.windows.1 | PASS |
| Wrangler | 4.176.1 | PASS |

## Readiness Checks

| # | Check | Result | Notes |
|---|---|---|---|
| 1 | Git and GitHub | PASS | Forked learn-mcp, cloned repository locally and connected GitHub Desktop. |
| 2 | Terminal | PASS | Node.js, npm, Git and Wrangler versions verified. |
| 3 | TypeScript | PASS | Understood Zod validation, async/await and HTTP 404 handling. |
| 4 | HTTP, JSON and APIs | PASS | Verified GitHub API response: HTTP 200, JSON content type and default branch main. |
| 5 | SQL Basics | PASS | Query result: Karachi Foods — 500. Orders of 300 and 200 were added. |
| 6 | Keeping Secrets Safe | PASS | Local secrets will be stored in .dev.vars and never committed to GitHub. |
| 7 | Working with Claude | PASS | Created a Claude Project, connected GitHub fork and read build-mcp-server skill. Recommended deployment: remote Streamable HTTP. |

## Important Security Notes

- Never commit API keys, tokens or passwords.
- Keep .dev.vars out of Git.
- Rotate any secret that gets exposed publicly.
- Never allow an AI agent to commit or push without my approval.

## Final Result

All seven readiness checks completed.

Ready to proceed to Step 01.