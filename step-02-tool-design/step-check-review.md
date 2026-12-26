# Check of step-02-tool-design before commit

Checked on 26 December 2026 with the work-checker skill. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** your local repository through the coding agent on Windows, with `stepcheck step-02-tool-design --run --live --save step-02-tool-design/step-check.md`. The skill self-test was run earlier in the conversation; 35 of 38 tests passed, with three Windows-specific failures in the checker (`--run` npm lookup and saved-report seal checks).

## 1. What the code found

5 exception(s). For each one, in the code's own words, then the likely cause:

- [ ] **"NOTES.md: no `Practice:` line: step 22's scorer reads it (not graded)"**. The line is present at `step-02-tool-design/NOTES.md` line 57 as `Practice: Not attempted yet; I will answer the 15 questions independently as instructed in the README.` The checker's regex requires an answered format such as `Practice: 1 B, ...` (`skills/work-checker/scripts/check.py`, line 270), so it does not recognize the honest "not attempted yet" wording. No answers should be invented; replace the line after answering the questions if desired. Practice is not graded and adds nothing to the submission checklist.
- [ ] **"Git: no package-lock.json committed: pin versions"**. `step-02-tool-design/package-lock.json` exists (183,121 bytes), but it is untracked because no commit was made. Check that it is included in the learner's commit.
- [ ] **"Typecheck, tests and architecture (--run): `npm typecheck` exited with code 127. What it said: [WinError 2] The system cannot find the file specified"**. Likely because the checker runs the list command `["npm", "run", s]` (`skills/work-checker/scripts/check.py`, line 329) without a shell, and on Windows `npm` resolves to `npm.cmd`; a direct `npm run typecheck` from `step-02-tool-design/` exited 0. Check by rerunning the checker where `npm.cmd` resolves; no learner code change is indicated.
- [ ] **"Typecheck, tests and architecture (--run): `npm test` exited with code 127. What it said: [WinError 2] The system cannot find the file specified"**. Likely the same Windows `npm.cmd` lookup cause (`skills/work-checker/scripts/check.py`, line 329); a direct `npm test` from `step-02-tool-design/` exited 0 with `Test Files 1 passed (1)` and `Tests 3 passed (3)`. No learner code change is indicated.
- [ ] **"The live server (--live): it answered HTTP 403: {\"type\":\"https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/\",\"title\":\"Error 1010: Access denied\",..."**. Likely because Cloudflare's Error 1010 blocks Python `urllib`'s default User-Agent; the checker's `http()` makes a `urllib.request.Request` without setting a User-Agent (`skills/work-checker/scripts/check.py`, line 382). A direct request with the same MCP envelope and `User-Agent: Mozilla/5.0` returned HTTP 200 and listed `list_notes`, `get_note`, `create_note`, `delete_note`. No app change is indicated.

## 2. Claude's review: leads to check yourself

- [ ] **Fork synced with bootcamp repo.** Can't tell from the files: remotes are `origin` (`AishaJunaid20/learn-mcp`) and `upstream` (`panaversity/learn-mcp`), and no fetch was run. Check the sync state in GitHub Desktop.
- [ ] **All code is in `step-02-tool-design/` and pushed to the fork.** Files are present in the folder, but `git status` shows the Step 02 work is still untracked/uncommitted and not pushed.
- [ ] **No secrets are committed (`.dev.vars.example` only).** Evidence found: code report says "No key, token, password or connection string in the step's files | yes"; `step-02-tool-design/.gitignore` ignores `.dev.vars*` (line 5) while allowing `!.dev.vars.example` (line 6).
- [ ] **Server is deployed and the `/mcp` URL works.** Evidence found with caveat: `NOTES.md` line 3 is the live URL; direct HTTP test with a normal User-Agent returned HTTP 200 and all four tools. The checker's own live call was blocked by Cloudflare Error 1010.
- [ ] **Works in claude.ai or Claude Desktop.** Evidence found: `step-02-tool-design/claude.png` exists (186,255 bytes, 1500 x 2165) and was visually verified earlier to show the five-prompt notes workflow and correct tool use.
- [ ] **Works in ChatGPT (custom MCP server).** Evidence found: `step-02-tool-design/chatgpt.png` exists (352,399 bytes, 1630 x 3703) and was visually verified earlier to show the five-prompt notes workflow and correct tool use.
- [ ] **Screenshots committed as `claude.png` and `chatgpt.png`.** Evidence missing: both exist and are valid images, but both are untracked (`?? step-02-tool-design/claude.png`, `?? step-02-tool-design/chatgpt.png`).
- [ ] **`NOTES.md` starts with this step's live `/mcp` URL.** Evidence found: line 3 reads `Live server: https://learn-mcp-step-02.aishajunaid351.workers.dev/mcp`.
- [ ] **`NOTES.md` ends with three reflection lines in your own words.** Evidence found: lines 61-63 contain complete first-person text for what was learned, what was hard and how it was got past, and what will be learned next.
- [ ] **Tagged `step-02-done` and pushed.** Evidence missing: the tag does not exist, and the files are not committed or pushed.
- [ ] **Submitted through the form.** Can't tell from the files; the learner must submit or update the form after the commit/tag.
- [ ] **Required header and testing fields verified.** `Route: On my own` (line 4), `Hours: in class 0 · at home 5 · total 5` (line 5), the `## Claude and ChatGPT testing` section with all five prompts and the sentence that all five worked successfully in both clients (lines 43-53), and the honest `Practice:` line (line 57) are present. The Practice line is the only field the code report flags, because of its required `1 A-D` answer format.
- [ ] **`package-lock.json` verified.** The lockfile exists and contains the installed dependency tree; it is untracked and must be included in the learner's commit.
- [ ] **Non-blocking design lead: `list_notes` pagination.** The input has `limit` but no cursor/offset (`step-02-tool-design/src/index.ts`, lines 46-65), and the output has `hasMore` (`lines 86-90`). This is a design improvement to consider, not a blocker in the Step 02 checklist.

## 3. Not checked

- Fork synchronization with GitHub: no fetch was run.
- Form submission: outside the repository.
- Client sessions beyond the screenshots: `claude.png` and `chatgpt.png` were inspected visually earlier, but I did not connect to Claude or ChatGPT.
- Work-checker `--run`: blocked by Windows `npm` lookup (`WinError 2`); direct `npm run typecheck` and `npm test` passed.
- Work-checker `--live`: blocked by Cloudflare Error 1010 for Python `urllib`; direct same-envelope request with a normal User-Agent returned HTTP 200 and all four tools.
- Work-checker self-test: 35 of 38 passed earlier, with the three Windows-specific checker tests failing.

## 4. Your decisions

- [ ] Decide when to answer the 15 practice questions and replace line 57 with your own answered line; do not invent answers now.
- [ ] Review the full Step 02 diff in GitHub Desktop, including `package-lock.json`, `claude.png`, `chatgpt.png`, and whether to include `step-check.md` / `step-check-review.md`.
- [ ] Commit all Step 02 work, push, tag `step-02-done`, push the tag, and submit or update the form.
- [ ] Decide later whether `list_notes` needs a pagination cursor; it is not required to finish Step 02.
