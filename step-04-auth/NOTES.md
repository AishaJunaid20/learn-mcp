https://learn-mcp-step-04.aishajunaid351.workers.dev/mcp

# Step 04 — Authentication and Authorization with Better Auth

## Project Overview

**Bootcamp:** Panaversity — Build and Sell MCP Apps  
**Step:** 04 — Adding Authorization with Better Auth and D1  
**Time spent:** Approximately 10–11 hours  
**Worker:** `learn-mcp-step-04`  
**MCP endpoint:** `https://learn-mcp-step-04.aishajunaid351.workers.dev/mcp`

### Objective

Upgrade the Step 03 notes MCP server by adding authentication and authorization so that:

- Users must sign in before accessing protected MCP tools.
- Every request is associated with a verified user identity.
- Users belong to organizations with roles.
- Users can access only their own notes.
- Admin-only functionality is protected by server-side authorization.
- The remote MCP server works with Claude and ChatGPT.

## 1. Technology Stack

| Technology | Purpose |
|---|---|
| TypeScript | Application development |
| Cloudflare Workers | Serverless hosting |
| Cloudflare D1 | Authentication database |
| Cloudflare Workers KV | Notes storage |
| Better Auth | Authentication and OAuth |
| `@better-auth/mcp` | MCP OAuth authorization |
| `@better-auth/cimd` | Client ID Metadata Documents |
| Better Auth Organization Plugin | Organizations and roles |
| Better Auth JWT Plugin | Token signing |
| MCP SDK | MCP server and tools |
| Vitest | Automated testing |

## 2. Authentication and Authorization

Implemented email/password authentication using Better Auth.

The authentication system supports:

- User registration and sign-in.
- Session and OAuth client records in D1.
- OAuth authorization for remote MCP clients.
- Organization membership and role management.
- Personal organization creation for a user's first sign-in.
- Custom login, signup, organization-selection and consent pages.

### OAuth and MCP Integration

Integrated:

- `mcp()` from `@better-auth/mcp`
- `cimd()` from `@better-auth/cimd`
- `jwt()` from `better-auth/plugins`

The server exposes OAuth discovery metadata and protects the MCP endpoint with authentication.

Client ID Metadata Documents are supported, with Dynamic Client Registration retained as a compatibility fallback.

## 3. User Identity and Multi-Tenant Notes

Implemented authenticated identity handling inside MCP tool requests.

The server obtains user identity and organization context from verified authentication data rather than trusting identity values supplied as tool arguments.

### Notes Isolation

Notes are stored in Cloudflare Workers KV.

Keys are scoped using organization and owner identity:

`org:<orgId>:user:<userId>:note:<noteId>`

This prevents users from accessing another user's notes by guessing note IDs.

### Role-Based Authorization

Implemented two roles:

- **Admin:** Can access administrative functionality.
- **Member:** Can use permitted notes functionality but cannot access admin-only operations.

Added the `list_company_members` tool with server-side admin authorization.

## 4. Security Improvements

Implemented CIMD fetch protections, including:

- Origin-aware metadata handling.
- Self-fetch short-circuiting.
- HTTPS-only external metadata fetching.
- Manual redirect handling.
- Request timeout and response-size limits.
- Regression tests for metadata-fetch behavior.

Additional security practices:

- Keep authentication secrets outside committed source code.
- Use `.dev.vars` for local development secrets.
- Use Cloudflare Worker secrets for production.
- Validate authentication on protected requests.
- Enforce authorization inside tool handlers.

## 5. Testing and Verification

### Automated Tests

- Vitest: **82 passed, 1 skipped**
- TypeScript type-checking: passed.
- Focused lint checks: passed.

### MCP Inspector

Successfully connected the deployed MCP server using MCP Inspector.

Verified all five tools:

- `create_note`
- `get_note`
- `list_notes`
- `delete_note`
- `list_company_members`

Tested note creation, retrieval, listing and deletion. Also verified company-member listing with the authenticated admin account.

### Production Deployment

**Worker:** `learn-mcp-step-04`

**Production endpoint:**

`https://learn-mcp-step-04.aishajunaid351.workers.dev/mcp`

The latest deployment was active with 100% traffic.

## 6. Client Integration

### Claude

Successfully connected the deployed Step 04 MCP server to Claude.

Verified authentication and notes-tool usage.

Test note:

- **Title:** `Claude Step 04 Test`
- **Tag:** `other`
- **Result:** Successfully created and retrieved.

Screenshot: `auth-claude.png`

### ChatGPT

Successfully connected the deployed server through the custom MCP connector named `MCP-auth-04`.

Verified that ChatGPT could call `list_notes` using the Step 04 connector and retrieve the authenticated account's note.

Test note:

- **Title:** `ChatGPT Step 04 Test`
- **Content:** `Testing authenticated MCP connection from ChatGPT.`
- **Result:** Connector authentication and note-tool access verified.

Screenshot: `auth-chatgpt1.png`  `auth-chatgpt2.png`

**Important:** Both tests used the Step 04 connector, not Step 02 or Step 03.

## 7. Evidence and Screenshots

The following screenshots are saved in this folder:

- `auth-claude.png` — Claude connector authentication and tool usage.
- `auth-chatgpt1.png and auth-chatgpt2` — ChatGPT connector authentication and tool usage.

## 8. Learning Reflection

**What I learned:** I learned how OAuth authentication works for remote MCP servers, how Better Auth integrates with Cloudflare D1, and how verified user identity, organizations and roles can protect MCP tools and user data.

**What was difficult:** Debugging OAuth and CIMD metadata handling and connecting the server to Claude and ChatGPT.

**How I solved it:** I investigated authentication requests, tested the deployed server, fixed metadata-fetching issues and verified both client integrations.