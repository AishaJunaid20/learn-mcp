# Step 03 notes: Resources and Prompts: The Other Two MCP Primitives

Live server: https://learn-mcp-step-03.aishajunaid351.workers.dev/mcp
Route: On my own
Hours: in class 0 · at home approximately 8-9 hours· total approximately 8-9 hours

## What I built and how to run it

This step extends the Step 02 notes server (`learn-mcp-step-03`) with:

- The existing four notes tools (`list_notes`, `get_note`, `create_note`, `delete_note`), preserving their behavior, schemas, annotations, structured outputs, and error handling.
- A dynamic resource template `note://{id}` that exposes each saved note as a read-only `text/plain` resource. Its content includes the note ID, title, tag, creation timestamp, and body.
- Resource-list-changed notifications requested through `handler.notify.resourcesChanged()` after a successful `create_note` or `delete_note` operation.
- A `summarize_notes` prompt with an optional validated `tag` argument. The prompt guides the model to use the notes tools and note resources when summarizing.

Run locally from `step-03-resources-and-prompts/`:

```powershell
npm run typecheck
npm test
npm run dev
```

`npm run check` currently reports inherited formatting/lint issues in the copied project files. Those pre-existing Step 02 issues have deliberately not been changed as part of Step 03.

## My decisions

- **Shared `formatNoteText` helper:** I used one helper for both `get_note` and `resources/read`. This keeps the note's readable format consistent and avoids maintaining the same formatting logic twice.
- **Consistent `ResourceNotFoundError`:** Invalid note IDs and valid-looking IDs that do not exist both produce `ResourceNotFoundError`. This gives resource reads a consistent not-found response.
- **Module-level handler:** I kept the `createMcpHandler` result in a module-level `handler` so successful note writes and deletes can request a resource-list-changed notification through the handler.
- **Prompt validation:** I made the prompt's `tag` argument optional and validated it with the existing `noteTagSchema`, keeping its accepted values consistent with the notes tools.
- **No custom event-bus workaround:** I did not add a custom SSE implementation or an unsupported event bus. The implementation stays within the supported `createMcpHandler` API.

## How `subscriptions/listen` and `resources/list_changed` work (and their limitation)

- Registering the resource template with `server.registerResource(...)` provides resource listing, resource-template listing, and resource reading. The server advertises resource list-change support.
- `handler.notify.resourcesChanged()` publishes a `resources_list_changed` event through the handler's in-memory event bus.
- In the current `agents/mcp/server` and `workerd` test setup, the listener acknowledgement works, but publishing an event from a separate HTTP request attempts to write to a stream owned by another request. The runtime rejects this with `Cannot perform I/O on behalf of a different request`.
- Therefore, the cross-request resource-change notification delivery test is **skipped**, not passed. The acknowledgement test remains active. This limitation is documented rather than hidden or worked around with an unsupported implementation.
- A Worker-safe cross-request coordination mechanism, such as a Durable Object-based approach, can be investigated in a later step. It has not been implemented in Step 03.

## Why MCP prompts are less automatic than Skills over MCP

- An MCP prompt is a reusable, user-controlled prompt. The user generally has to find and select it in the client, then provide any arguments. How prompts appear depends on client support.
- A Skill over MCP is exposed as a resource that the model can discover and read when relevant, following the skill-loading approach taught in the later course step.
- For this project, `summarize_notes` is useful for learning the MCP prompt primitive. A reusable production procedure may be better packaged as a Skill when the model should discover and load the instructions on demand.

## Tool, resource, or prompt? (Server review)

| Feature | Primitive | Who controls it | Why it fits here | Should it move? |
|---|---|---|---|---|
| `list_notes` | Tool | Model | Accepts filtering, sorting, and limit inputs and returns note summaries. | No. It is an operation the model can call. |
| `get_note` | Tool | Model | Retrieves one note's full content and remains useful for clients that do not expose resources. | No. Keep it as a portable tool fallback. |
| `create_note` | Tool | Model | Writes data to Workers KV, so it has a side effect. | No. Writes belong in tools. |
| `delete_note` | Tool | Model | Deletes data from Workers KV, so it has a destructive side effect. | No. Keep it as a tool; add confirmation in the relevant later step. |
| `note://{id}` | Resource template | App / user | Exposes read-only note data at a stable URI that a client can attach to context. | No. This is an appropriate resource. |
| `summarize_notes` | Prompt | User | Provides a reusable request with an optional tag argument. | Keep it here to learn prompts. Consider a Skill for a production workflow that should be model-discovered. |

## Client testing and screenshots

Live client testing was completed using MCP Inspector, Claude, and ChatGPT.

- **MCP Inspector:** Successfully tested all four tools, the `note://{id}` resource template, resource reading, and the `summarize_notes` prompt.
- **Claude:** Connected successfully. Tested `create_note` and `get_note`. Direct resource reading and prompt support were not available for verification in this chat.
- **ChatGPT:** Connected successfully. Tested `create_note` and `get_note`. Direct resource reading and prompt support were not available for verification in this chat.

The resource functionality was independently verified through MCP Inspector. Client limitations are documented separately from server functionality.

All testing screenshots are saved in the `screenshots/` folder.
## Practice

Not filled in yet. Add the answers only after completing the actual Practice questions from the Step 03 repository instructions. The question text and answer key are not included in this notes file, so answers should not be guessed.

## Reflection

- **What I learned:** I learned the difference between MCP tools, resources, and prompts. Tools let the model perform operations, including actions that change data. Resources expose read-only information through stable URIs that a client can read or attach to the conversation. Prompts provide reusable, user-selected instructions. I also learned how a resource template can expose individual notes and how a shared formatting helper keeps tool and resource output consistent.
- **What was hard, and how I got past it:** The hardest part was understanding resource-change notifications in the Cloudflare Workers runtime. The listener acknowledgement worked, but sending a notification from another request caused the `workerd` cross-request I/O error. I investigated the handler and runtime behavior, kept the implementation within the supported API, documented the limitation, and skipped only the test that cannot pass in this environment instead of claiming it worked.
 - **What I will learn next on my own:** I will explore how Durable Objects can coordinate events safely across Worker requests and instances. I also want to learn MCP authorization and authentication to protect resources and tools for individual users.

### MCP Inspector Testing

**Client:** MCP Inspector  
**Server:** `learn-mcp-step-03`  
**Endpoint:** `https://learn-mcp-step-03.aishajunaid351.workers.dev/mcp`  
**Connection:** Successful

**Verified results:**
- Server connection successful.
- All four tools discovered: `create_note`, `list_notes`, `get_note`, `delete_note`.
- `create_note` successfully created a test note.
- `list_notes` successfully returned the test note.
- `get_note` successfully returned the complete note.
- Resource template `note://{id}` discovered successfully.
- Resource read successfully returned the note content with MIME type `text/plain`.
- `summarize_notes` prompt discovered and retrieved successfully. Its generated instructions were verified.

**Test note:**
- Title: Step 03 Resource Test
- ID: `4f2ece07-6afd-4f81-b10a-4867fc439ea6`
- Tag: `other`

**Notification limitation:**
Cross-request `resources/list_changed` delivery could not be verified in the current Workerd environment. The test remains skipped and the limitation is documented.

**Screenshots saved:**
- `01-server-connected.png`
- `02-tools-discovered.png`
- `03-resource-template.png`
- `04-resource-read.png`
- `05-prompt-discovered.png`
- `delete_note` successfully deleted the test note.
- Test note cleanup completed.
### Claude Client Testing

- Connected successfully to the deployed Step 03 MCP server.
- Successfully tested `create_note` and `get_note`.
- Claude did not expose direct MCP resource-reading capability in this chat.
- Resource functionality was independently verified using MCP Inspector.
- MCP prompt support was not available for verification in this chat.

**Test note:**
- Title: Claude Step 03 Test
- ID: `04c760b9-6786-4fe6-b7b7-061ac5466653`
- Tag: `other`

**Screenshots:**
- `claude1.png`
- `claude2.png`

### ChatGPT Client Testing

- Connected successfully to the deployed Step 03 MCP server.
- Successfully tested `create_note` and `get_note`.
- ChatGPT did not expose direct MCP resource-reading capability in this chat.
- Resource functionality was independently verified using MCP Inspector.
- MCP prompt support was not available for verification in this chat.

**Test note:**
- Title: ChatGPT Step 03 Test
- ID: `83581674-f718-493f-832e-6fcaaf1caf08`
- Tag: `other`

**Screenshots:**
- `chatgpt1.png`
- `chatgpt2.png`
- `chatgpt3.png`
- `chatgpt4.png`


Practice:
1 D
2 A
3 B
4 C
5 D
6 A
7 B
8 C
9 D
10 B
11 C
12 B
13 A
14 D
15 A