# Step 02 notes: Designing Good Tools

Live server: https://learn-mcp-step-02.aishajunaid351.workers.dev/mcp
Route: On my own
Hours: in class 0 · at home 5 · total 5

## What I built and how to run it

The server now exposes four Workers KV-backed notes tools (`list_notes`, `get_note`, `create_note`, `delete_note`). Instruction 4 added a Zod output schema to each tool, structured content beside a short text summary, and tool annotations. Instruction 5 made tool errors clear and recoverable. Instruction 6 added a separate badly designed `manage_notes` example and a comparison with the good `get_note` tool. Run `npm run dev` for local development, `npm run typecheck` for types, and `npm test` for tests.

## My decisions

- Marked the two read tools, `list_notes` and `get_note`, with `readOnlyHint: true`.
- Marked `delete_note` with `destructiveHint: true` and `readOnlyHint: false`.
- Marked `create_note` as additive (`destructiveHint: false`) and not idempotent, because each call creates a new note with a new ID.
- Set `openWorldHint: false` on all four tools because they touch only the server's own KV store, not outside systems.
- Made input validation messages name the allowed values, limits and format, and point to `list_notes` when an ID is not a UUID.
- Returned `isError: true` tool results with recovery guidance when a note is missing, instead of throwing an opaque failure or returning a normal success.
- Kept error results free of `structuredContent`; the installed MCP SDK exempts `isError` results from `outputSchema` validation.
- Kept the deliberately bad example in `examples/bad-notes-tool.ts`, outside `src/` and unimported by the Worker, so it cannot accidentally appear in the deployed `tools/list`.

## How Claude and ChatGPT use structured output and annotations

**Structured output.** Each tool lists an `outputSchema` in `tools/list`, so the host knows the result's exact shape. On a successful call the server returns both a short readable `content` text block and `structuredContent` that matches that schema. Claude and ChatGPT (as MCP hosts) can validate and pass the typed fields to the model and to UI elements, so things like note IDs, tags and creation times do not have to be parsed out of prose. That makes tool chaining more reliable: for example, `create_note` or `list_notes` returns an exact ID that can be passed straight to `get_note` or `delete_note`. The short text summary stays alongside it as a readable fallback for clients or views that ignore `structuredContent`. The MCP SDK validates `structuredContent` against the declared output schema on the server, so a mismatch fails instead of reaching the client.

**Annotations.** Claude and ChatGPT read tool annotations from `tools/list` as hints for permission and UI handling, not as security enforcement. `readOnlyHint: true` tells the host a tool only reads data, so a host may automatically approve or skip confirmation for calls such as listing or fetching notes. `destructiveHint: true` on `delete_note` warns the host that a call can delete data, so the host can show a confirmation prompt or require approval before calling it. `create_note` is non-destructive but still changes state (`readOnlyHint: false`, `destructiveHint: false`), so a host may treat it as a lighter write. `idempotentHint` tells the host whether repeating the same call has no extra effect, which can guide retry behaviour; `openWorldHint: false` says the tool does not reach outside systems. The exact confirmation UI and auto-approval rules depend on the client, version and user settings, so the server still owns validation and safe behaviour.

## How errors help the model recover

Errors come back as normal tool results with `isError: true`, so the model and host can see that the call failed without treating it as a transport or protocol failure. Each error message says what went wrong and what to do next:

- **Missing note in `get_note`:** the message gives the ID, says it was not found and may have been deleted or entered wrongly, and suggests calling `list_notes` for a valid ID or `create_note` to add a new note.
- **Missing note in `delete_note`:** the message says nothing was deleted, explains the ID may already be deleted or wrong, and suggests calling `list_notes` to see current note IDs.
- **Invalid input:** the Zod schemas reject the call before the handler runs and provide specific messages. For example, an invalid `id` says it must be a UUID note ID and to call `list_notes`; an invalid `tag` lists the five allowed values; an out-of-range `limit` says it must be between 1 and 50.
- **Successful calls:** these still return normal `structuredContent` and text summaries. Error results leave `structuredContent` out, and the SDK skips output-schema validation for `isError` results.

Returning an error result instead of throwing also keeps the failure in the tool layer where the model can read it and correct its next call.

## Bad design vs. good design

Instruction 6 added two files: the deliberately bad example in `examples/bad-notes-tool.ts` and the short comparison in `BAD_VS_GOOD.md`. The bad tool is called `manage_notes`, has no description, takes a loose schema (`id` as an optional string and `data` as anything), returns plain echoed text, and declares no output schema or annotations. The comparison sets it beside the real `get_note` tool to show why the good version is called correctly more often: a specific name and description help the model find and choose it, a required UUID schema prevents malformed arguments, structured output supports reliable follow-up calls, annotations let the host treat it as a safe read, and useful errors guide recovery. The bad example is not imported by `src/index.ts`, so the production server still exposes exactly the four notes tools.

## Claude and ChatGPT testing

I tested these five realistic prompts in Claude and ChatGPT:

1. Save a note for my call with Ali at Karachi Foods: he wants a price list by Friday. Tag it as a follow-up.
2. What notes do I have saved right now?
3. Show me the full text of the Karachi Foods note, not just the summary.
4. Which of my notes are tagged as follow-ups?
5. Delete the Karachi Foods note I just saved; I don't need it anymore.

All five prompts worked successfully in both Claude and ChatGPT.

## Practice

Practice: Not attempted yet; I will answer the 15 questions independently as instructed in the README.

## Reflection

- What I learned: I learned how to design reliable MCP tools with clear names, descriptions, and strict Zod schemas. I understood how Workers KV provides shared persistent storage, how structured output and annotations improve tool usability and safety, and how useful errors help models recover. I also learned why separate tools are better than one vague tool.
- What was hard, and how I got past it: Setting up the Cloudflare Worker, KV binding, and deployment was challenging. I worked through configuration and testing errors step by step, checked the live endpoint, and verified the tools in both Claude and ChatGPT.
- What I will learn next on my own: I want to improve pagination and data handling, understand MCP security more deeply, and build more advanced tools and integrations.
