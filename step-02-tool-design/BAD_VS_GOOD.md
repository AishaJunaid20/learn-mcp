# Bad vs. good tool design

This comparison accompanies [`examples/bad-notes-tool.ts`](examples/bad-notes-tool.ts), which defines a deliberately badly designed `manage_notes` tool. The good version it replaces is the real `get_note` tool in [`src/index.ts`](src/index.ts). The bad example lives outside `src/` and is never imported by the Worker entrypoint, so it cannot appear in the production server's `tools/list`.

## Side by side

| Design choice           | Bad: `manage_notes`                                                                                                                                                                                            | Good: `get_note`                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**                | `manage_notes` sounds like a tool that can list, read, create and delete notes. It hides the one action the caller wants and is a poor search match for requests like "show the full note from Karachi Foods". | `get_note` names one clear action. Its words match how a user asks to read a saved note, so the model can find and choose it.                               |
| **Description**         | None. The model only sees a vague name and a loose schema, so it has to guess when the tool applies, what it returns, and when to use a different tool.                                                        | States that it returns one note's full title, text, tag and creation time by ID, and that it comes after `list_notes` when full text is needed.             |
| **Input schema**        | `id` is an optional free string and `data` accepts anything. Empty strings, malformed IDs and irrelevant fields reach the handler, and the model gets no format guidance in the schema.                        | Requires `id` as a UUID with a field description and an actionable error pointing to `list_notes`. Invalid calls fail early and clearly.                    |
| **Output**              | Returns only plain text echoing JSON. The model cannot rely on typed fields, and there is no separate readable summary.                                                                                        | Declares an `outputSchema`, returns matching `structuredContent` with `{ note: ... }`, and includes a short readable text summary.                          |
| **Annotations**         | None. The host cannot tell whether the tool only reads data or changes it, so it must assume the worst for permission prompts.                                                                                 | Declares `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` and a title, so hosts can handle it as a safe read. |
| **Errors and recovery** | Gives no validation rules, no recovery guidance and only an unhelpful echo of the call.                                                                                                                        | Rejects bad IDs with the expected format and next step, and a missing note returns `isError: true` with advice to call `list_notes`.                        |

## Why the good version is called correctly more often

A model never reads the handler code. It chooses tools from the names, descriptions and schemas returned by `tools/list`, and hosts such as Claude search those same fields when tools load on demand. `get_note` wins on each part of that interface:

1. **Right tool selection.** The specific name and opening description words tell the model exactly when to read one note, while `manage_notes` is ambiguous enough to be picked for listing, creating or deleting instead.
2. **Right arguments.** The tight schema shows the model that a required UUID is wanted and rejects guesses before they reach KV, instead of silently accepting bad optional fields.
3. **Reliable follow-up calls.** Structured output gives the next tool or view exact IDs and fields, while the good error message steers the model back to `list_notes` when an ID is stale.
4. **Safer host behaviour.** Annotations let the host treat `get_note` as a read-only call, while an unannotated tool gets no such hint.

In short, the good design gives the model less to guess and the host more to work with, so it is chosen and called correctly more often.
