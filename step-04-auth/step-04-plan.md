# Step 04 Implementation Plan & Verified Progress

All work is scoped strictly to `step-04-auth/` with zero new paid services, no remote D1 changes, and no deployment/Git actions.

## Completed Tasks (Tasks 1–5)

- **CIMD metadata fetcher** (`src/cimd-fetch.ts`, `test/cimd-fetch.test.ts`): Workers-compatible `fetchClientMetadataResource` (HTTPS only, no credentials, `redirect: "manual"`, rejects redirects, passes `304`, preserves conditional headers, 5s timeout + abort, 5 KB cap, no Node.js imports). Verified `23/23` tests passing.
- **Better Auth D1 schema** (`migrations/0001_better_auth.sql`): 15 tables, 22 explicit indexes, reviewed and applied to **local D1 only**.
- **Local environment** (`.dev.vars.example`, git-ignored `.dev.vars`): Configured locally without exposing secrets.
- **Task 2 — Signup/Login/Logout UI** (`src/auth.ts`, `src/auth-pages.ts`, `src/index.ts`, `test/auth-ui.test.ts`): Email/password auth pages with CSP nonces, secure cookie attributes, and origin checks. Verified `6/6` tests passing prior to Task 6.
- **Task 3 — Personal org creation** (`src/auth.ts`, `test/personal-org.test.ts`): Atomic D1 batch `INSERT OR IGNORE` with ownership/slug verification and `admin` creator role. Verified `7/7` tests passing.
- **Task 4 — Org selection** (`src/auth.ts`, `src/auth-pages.ts`, `src/index.ts`, `test/select-org.test.ts`): Protected `GET`/`POST /select-organization` with D1 membership pre-check, exact `Origin`, JSON content-type, body cap, and full `Set-Cookie` forwarding. Verified `4/4` tests passing.
- **Task 5 — Secure OAuth consent** (`package.json`, `package-lock.json`, `src/auth.ts`, `src/auth-pages.ts`, `src/index.ts`, `test/consent.test.ts`): Direct `@better-auth/oauth-provider@1.7.32`, signed single-use `consent_context` (atomic D1 `INSERT OR IGNORE` tombstone, fail-closed without rollback), strict redirect/state/issuer/duplicate-param validation, `Referrer-Policy: no-referrer`, and `ORG_CHANGED`/`CONSENT_USED` recovery messages. Verified `10/10` tests passing.

## Task 6 — Discovery, Token Binding, `/mcp` Auth, KV Scoping & Admin Tool

### Phase 1: Discovery routing & org-aware OAuth claims — VERIFIED
- `src/auth.ts`: Added `CompanyRole`, `parseCompanyRole`, `CompanyMemberSummary`, `verifyOAuthConsentForOrg`, `listOrganizationMembers`, and configured `mcp.postLogin` (`consentReferenceId`) and `mcp.customAccessTokenClaims` (rejects missing/revoked membership or roles other than `"admin"` / `"member"`).
- `src/index.ts`: Added `WELL_KNOWN_DISCOVERY_PATHS` and `handleDiscovery` (`GET`/`HEAD` only; rewrites root `/.well-known/oauth-authorization-server` to `/.well-known/oauth-authorization-server/api/auth`).
- Verification: `tsc --noEmit` exited `0`; `test/consent.test.ts` passed `10/10`.

### Phase 2: Protect `/mcp` with `requireMcpAuth` & live D1 verification — VERIFIED
- `src/auth.ts`: Exported `resolveBaseUrlAndResource`.
- `src/index.ts`: Added `handleMcp` wrapping `/mcp` (except CORS `OPTIONS` preflight) in `requireMcpAuth` with explicit `resource` and `issuer`. Validates `sub`, `azp`, and `orgId` claims, checks `verifyOAuthConsentForOrg` and live `verifyUserMembership` + `parseCompanyRole` (`"admin"` | `"member"` only) in D1 before forwarding with `withMcpAuthProps(ctx, { userId, orgId, role })`. Fails closed with JSON-RPC `403`.
- Verification: `tsc --noEmit` exited `0`; `vp lint` reported `0` warnings / `0` errors on `src/auth.ts` and `src/index.ts`; verified by `test/mcp-auth.test.ts`.

### Phase 3: Scoped KV notes & `list_company_members` tool — VERIFIED
- `src/index.ts`: Added `requireToolAuthContext()` via `getMcpAuthContext()`. Scoped all notes KV reads/writes/lists/deletes and `note://{id}` resource template operations to `org:<orgId>:user:<userId>:note:<noteId>` with cursor-paginated `readAllNotes` (`MAX_KV_LIST_PAGES = 20`) and `assertScopeSegment` colon guard. Added read-only, admin-only `list_company_members` tool with `z.strictObject({})` input schema (zero identity arguments).
- Verification: Verified by `test/mcp-auth.test.ts` (cross-user, cross-org, raw KV key format, legacy unprefixed key isolation, admin/member/extra-arg enforcement) and `test/index.test.ts`.

### Phase 4: Authentic OAuth tests & final verification — VERIFIED
- Created `test/mcp-auth.test.ts` using genuine locally issued OAuth access tokens (PKCE `S256` + consent + `authorization_code` + `refresh_token` grants), covering all 6 discovery routes (`200`/`405`), `401` challenges, malformed/forged/expired/wrong-aud/wrong-iss/missing-`orgId` rejection, `refresh_token` `orgId` preservation, invalid role (`owner`, `superadmin`, empty), mismatched `oauthConsent.referenceId`, immediate demotion/revocation, cross-user/cross-org KV and `note://{id}` isolation, legacy key inaccessibility, and `list_company_members` access control.
- Updated `test/index.test.ts` to acquire a genuine local OAuth Bearer token via PKCE + consent in `beforeAll` and updated `tools/list` expectation to include `list_company_members` (keeping all existing assertions intact).
- Updated `test/auth-ui.test.ts` to assert unauthenticated `/mcp` returns `401` with `WWW-Authenticate` (`resource_metadata`).
- Verification results:
  - `npx tsc --noEmit`: exit `0`.
  - `npx vp lint` (10 files: `src/*.ts`, `test/mcp-auth.test.ts`, `test/consent.test.ts`, `test/select-org.test.ts`, `test/personal-org.test.ts`, `test/auth-ui.test.ts`, `test/cimd-fetch.test.ts`): `0` warnings, `0` errors. (`test/index.test.ts` retains 10 pre-existing lint errors left untouched.)
  - Test suite (all 7 files): `61` passed, `1` pre-existing skip (`test/index.test.ts` cross-request SSE).
    - `test/mcp-auth.test.ts`: `4/4` passed
    - `test/index.test.ts`: `7/7` active passed (`1` pre-existing skip)
    - `test/auth-ui.test.ts`: `6/6` passed
    - `test/consent.test.ts`: `10/10` passed
    - `test/select-org.test.ts`: `4/4` passed
    - `test/personal-org.test.ts`: `7/7` passed
    - `test/cimd-fetch.test.ts`: `23/23` passed

## Known Limitations
- **Residual Task 5 TOCTOU race:** A narrow window remains between D1 membership/org verification and Better Auth's internal query inside `oauth2Consent()` because D1 lacks interactive cross-statement transactions and Better Auth does not accept an expected org ID parameter.
- **Consumed `consent_ctx` rows:** Tombstones in `verification` (`identifier = 'consent_ctx'`) are intentionally retained on downstream failure and should be pruned by a future scheduled cleanup job outside the request hot path.
- **Legacy unprefixed KV notes:** Any pre-Task-6 `note:<id>` entries in KV are intentionally unreachable after tenant+user scoping.
- **CIMD DNS pinning:** Workers `fetch()` cannot pin resolved DNS IPs (documented in `src/cimd-fetch.ts`).
