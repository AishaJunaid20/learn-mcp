# Step 01 plan and status

> Note: No `step01-plan.md` existed in the repository before this update, so this file was created to record the requested Step 01 status alongside the Step 02 Instruction 6 progress snapshot.

## Current Step 01 status

- Step 01 (`step-01-hello-world/`) is tagged `step-01-done` from earlier work.
- No files in `step-01-hello-world/` were modified during Step 02 Instructions 1 to 6.
- No Step 01 deployment, commit, tag, or push was performed during this update.

## Latest update — Step 02 Instruction 6 (Compare a bad design with a good one)

- Added `step-02-tool-design/examples/bad-notes-tool.ts`, a deliberately bad `manage_notes` example with a vague name, loose schema, no description, no output schema and no annotations.
- Kept the bad example outside `src/` and unimported by the Worker, so the production Step 02 server still exposes only `list_notes`, `get_note`, `create_note` and `delete_note`.
- Added `step-02-tool-design/BAD_VS_GOOD.md` comparing the bad example with the good `get_note` tool and explaining why the good version is called correctly more often.
- Updated `step-02-tool-design/NOTES.md` with the bad-versus-good learning section and updated `step-02-tool-design/tsconfig.json` to type-check `examples/`.
- Verification: `npm run typecheck` passed; `npm test` passed (1 test file, 3 tests); formatting checks passed for changed source, example, notes and comparison files; `step-01-hello-world/` and `step-02-tool-design/README.md` remained untouched.
- Instruction 7 has not been started. No deploy, commit, tag, or push was performed.

## Pending for later

- Step 02 Instruction 7 — deploy and test tool selection in Claude and ChatGPT — awaits explicit approval.
- Any future Step 01 work remains separate from Step 02 and requires its own approval.
