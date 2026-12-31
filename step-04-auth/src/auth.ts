import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { constantTimeEqual, makeSignature } from "better-auth/crypto";
import { jwt, organization } from "better-auth/plugins";
import { z } from "zod";
import { createFetchClientMetadataResource } from "./cimd-fetch.js";

export const LOGIN_PAGE_PATH = "/login";
export const CONSENT_PAGE_PATH = "/consent";
export const SELECT_ORG_PAGE_PATH = "/select-organization";
export const MCP_RESOURCE_PATH = "/mcp";
export const PERSONAL_ORG_ROLE = "admin";
const PERSONAL_ORG_ID_PREFIX = "personal_";
const PERSONAL_ORG_SLUG_PREFIX = "personal-";
const PERSONAL_MEMBER_ID_PREFIX = "member_personal_";
const MAX_PERSONAL_ORG_OWNER_NAME_LENGTH = 80;
const CONSENT_CONTEXT_MAX_TTL_SECONDS = 600;
const CONSENT_CONTEXT_SIGN_PREFIX = "consent-ctx:v1:";

const consentContextPayloadSchema = z.strictObject({
	v: z.literal(1),
	jti: z.string().min(16).max(64),
	userId: z.string().min(1),
	sessionId: z.string().min(1),
	organizationId: z.string().min(1),
	oauthQueryHash: z.string().min(1),
	exp: z.number().int(),
});

const CONSENT_CTX_VERIFICATION_IDENTIFIER = "consent_ctx";
const CONSENT_CTX_ID_PREFIX = "consent_ctx:";

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToString(value: string): string | null {
	if (!/^[A-Za-z0-9_-]+$/.test(value)) {
		return null;
	}
	const padded = value.replaceAll("-", "+").replaceAll("_", "/");
	const padLength = (4 - (padded.length % 4)) % 4;
	try {
		const binary = atob(padded + "=".repeat(padLength));
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i += 1) {
			bytes[i] = binary.charCodeAt(i);
		}
		return new TextDecoder().decode(bytes);
	} catch {
		return null;
	}
}

async function sha256Base64Url(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return bytesToBase64Url(new Uint8Array(digest));
}

function toBase64Url(b64: string): string {
	return b64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function verifyOAuthQuerySignature(
	oauthQuery: string,
	rawSecret: string | undefined,
): Promise<boolean> {
	if (!oauthQuery) {
		return false;
	}
	const secret = requireAuthSecret(rawSecret);
	return verifyOAuthQueryParams(oauthQuery, secret);
}

/**
 * Creates a server-signed opaque single-use token binding a consent page render
 * (`GET /consent`) to the exact user, session, active organization, and `oauth_query`.
 */
export async function createConsentContext(
	input: {
		userId: string;
		sessionId: string;
		organizationId: string;
		oauthQuery: string;
		oauthQueryExp?: number;
	},
	rawSecret: string | undefined,
): Promise<string> {
	const secret = requireAuthSecret(rawSecret);
	const now = Math.floor(Date.now() / 1000);
	const maxExp = now + CONSENT_CONTEXT_MAX_TTL_SECONDS;

	let exp = maxExp;
	if (input.oauthQueryExp !== undefined) {
		if (
			!Number.isFinite(input.oauthQueryExp) ||
			!Number.isInteger(input.oauthQueryExp) ||
			input.oauthQueryExp <= now
		) {
			throw new Error("Authorization request has expired or has an invalid expiry.");
		}
		exp = Math.min(maxExp, input.oauthQueryExp);
	}

	const jtiBytes = new Uint8Array(18);
	crypto.getRandomValues(jtiBytes);
	const jti = bytesToBase64Url(jtiBytes);

	const payload = {
		v: 1 as const,
		jti,
		userId: input.userId,
		sessionId: input.sessionId,
		organizationId: input.organizationId,
		oauthQueryHash: await sha256Base64Url(input.oauthQuery),
		exp,
	};

	const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
	const signature = toBase64Url(
		await makeSignature(`${CONSENT_CONTEXT_SIGN_PREFIX}${payloadB64}`, secret),
	);
	return `${payloadB64}.${signature}`;
}

/**
 * Verifies a server-signed `consent_context` token and checks that it matches the
 * authenticated user, session, exact `oauth_query`, and has not expired.
 */
export async function verifyConsentContext(
	token: string,
	expected: { userId: string; sessionId: string; oauthQuery: string },
	rawSecret: string | undefined,
): Promise<{ organizationId: string; jti: string; exp: number } | null> {
	const secret = requireAuthSecret(rawSecret);
	const parts = token.split(".");
	if (parts.length !== 2) {
		return null;
	}
	const [payloadB64, providedSig] = parts;
	if (!payloadB64 || !providedSig) {
		return null;
	}

	const expectedSig = toBase64Url(
		await makeSignature(`${CONSENT_CONTEXT_SIGN_PREFIX}${payloadB64}`, secret),
	);
	if (!constantTimeEqual(providedSig, expectedSig)) {
		return null;
	}

	const decoded = base64UrlToString(payloadB64);
	if (!decoded) {
		return null;
	}

	let rawPayload: unknown;
	try {
		rawPayload = JSON.parse(decoded);
	} catch {
		return null;
	}

	const parsed = consentContextPayloadSchema.safeParse(rawPayload);
	if (!parsed.success) {
		return null;
	}

	const now = Math.floor(Date.now() / 1000);
	if (parsed.data.exp < now) {
		return null;
	}

	if (parsed.data.userId !== expected.userId || parsed.data.sessionId !== expected.sessionId) {
		return null;
	}

	const expectedQueryHash = await sha256Base64Url(expected.oauthQuery);
	if (!constantTimeEqual(parsed.data.oauthQueryHash, expectedQueryHash)) {
		return null;
	}

	return {
		organizationId: parsed.data.organizationId,
		jti: parsed.data.jti,
		exp: parsed.data.exp,
	};
}

/**
 * Atomically marks a verified `consent_context` `jti` as consumed in D1's existing
 * `verification` table. Returns `true` for the single winner and `false` for replays
 * or racing concurrent requests.
 *
 * Consumed tombstones are intentionally NOT rolled back if `oauth2Consent()` fails
 * afterward, so a downstream error cannot reopen a replay window. Expired rows
 * (`identifier = 'consent_ctx'`) should be pruned by a future scheduled job, not
 * on the request hot path.
 */
export async function consumeConsentContextJti(
	db: D1Database,
	jti: string,
	exp: number,
): Promise<boolean> {
	const nowIso = new Date().toISOString();
	const expiresAtIso = new Date(exp * 1000).toISOString();
	const id = `${CONSENT_CTX_ID_PREFIX}${jti}`;

	const result = await db
		.prepare(
			'INSERT OR IGNORE INTO "verification" ("id", "identifier", "value", "expiresAt", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)',
		)
		.bind(id, CONSENT_CTX_VERIFICATION_IDENTIFIER, "consumed", expiresAtIso, nowIso, nowIso)
		.run();

	return result.meta.changes === 1;
}

export async function getOrganizationForMember(
	db: D1Database,
	userId: string,
	organizationId: string,
): Promise<UserOrganizationSummary | null> {
	const row = await db
		.prepare(
			`SELECT o."id", o."name", o."slug", m."role"
			 FROM "member" AS m
			 INNER JOIN "organization" AS o ON o."id" = m."organizationId"
			 WHERE m."userId" = ? AND o."id" = ?
			 LIMIT 1`,
		)
		.bind(userId, organizationId)
		.first<UserOrganizationSummary>();

	return row ?? null;
}

export interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_SECRET?: string;
	BETTER_AUTH_URL?: string;
}

export function resolveBaseUrlAndResource(rawBaseUrl: string | undefined): {
	baseURL: string;
	resource: string;
} {
	const trimmed = rawBaseUrl?.trim();
	if (!trimmed) {
		throw new Error("BETTER_AUTH_URL is required to configure Better Auth and MCP OAuth.");
	}

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new TypeError("BETTER_AUTH_URL must be a valid absolute URL.");
	}

	if (parsed.username !== "" || parsed.password !== "") {
		throw new TypeError("BETTER_AUTH_URL must not contain credentials.");
	}

	const baseURL = parsed.origin;
	const resource = new URL(MCP_RESOURCE_PATH, baseURL).toString();

	return { baseURL, resource };
}

function requireAuthSecret(rawSecret: string | undefined): string {
	const secret = rawSecret?.trim();
	if (!secret) {
		throw new Error("BETTER_AUTH_SECRET is required to configure Better Auth.");
	}

	return secret;
}

function formatPersonalOrgName(rawName: string): string {
	const trimmed = rawName.trim().slice(0, MAX_PERSONAL_ORG_OWNER_NAME_LENGTH);
	if (!trimmed) {
		return "Personal Organization";
	}
	return `${trimmed}'s Organization`;
}

export interface UserOrganizationSummary {
	id: string;
	name: string;
	slug: string;
	role: string;
}

export async function listUserOrganizations(
	db: D1Database,
	userId: string,
): Promise<Array<UserOrganizationSummary>> {
	const result = await db
		.prepare(
			`SELECT o."id", o."name", o."slug", m."role"
			 FROM "member" AS m
			 INNER JOIN "organization" AS o ON o."id" = m."organizationId"
			 WHERE m."userId" = ?
			 ORDER BY m."createdAt" ASC, o."id" ASC`,
		)
		.bind(userId)
		.all<UserOrganizationSummary>();

	return result.results.filter((row) => parseCompanyRole(row.role) !== null);
}

export type CompanyRole = "admin" | "member";

export function parseCompanyRole(rawRole: unknown): CompanyRole | null {
	if (rawRole === "admin" || rawRole === "member") {
		return rawRole;
	}
	return null;
}

export interface CompanyMemberSummary {
	userId: string;
	name: string;
	email: string;
	role: CompanyRole;
	joinedAt: string;
}

export async function verifyOAuthConsentForOrg(
	db: D1Database,
	userId: string,
	clientId: string,
	organizationId: string,
): Promise<boolean> {
	const row = await db
		.prepare(
			'SELECT "referenceId" FROM "oauthConsent" WHERE "userId" = ? AND "clientId" = ? AND "referenceId" = ? LIMIT 1',
		)
		.bind(userId, clientId, organizationId)
		.first<{ referenceId: string | null }>();

	return row?.referenceId === organizationId;
}

export async function listOrganizationMembers(
	db: D1Database,
	organizationId: string,
): Promise<Array<CompanyMemberSummary>> {
	const result = await db
		.prepare(
			`SELECT m."userId", u."name", u."email", m."role", m."createdAt" AS "joinedAt"
			 FROM "member" AS m
			 INNER JOIN "user" AS u ON u."id" = m."userId"
			 WHERE m."organizationId" = ?
			 ORDER BY m."createdAt" ASC, m."userId" ASC`,
		)
		.bind(organizationId)
		.all<{ userId: string; name: string; email: string; role: string; joinedAt: string }>();

	return result.results.flatMap((row) => {
		const role = parseCompanyRole(row.role);
		if (!role) {
			return [];
		}
		return [
			{
				userId: row.userId,
				name: row.name,
				email: row.email,
				role,
				joinedAt: row.joinedAt,
			},
		];
	});
}

export async function verifyUserMembership(
	db: D1Database,
	userId: string,
	organizationId: string,
): Promise<{ organizationId: string; role: string } | null> {
	const row = await db
		.prepare(
			'SELECT "organizationId", "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ? LIMIT 1',
		)
		.bind(userId, organizationId)
		.first<{ organizationId: string; role: string }>();

	return row ?? null;
}

export function personalOrganizationIdForUser(userId: string): string {
	return `${PERSONAL_ORG_ID_PREFIX}${userId}`;
}

/**
 * Atomically provisions a user's personal organization and `admin` membership
 * in a single D1 batch, then verifies ownership of both records.
 *
 * Uses deterministic server-derived IDs with `INSERT OR IGNORE` so repeated or
 * concurrent calls cannot create duplicate rows. If an ID or slug collision
 * prevents ownership verification, this function throws instead of accepting
 * another user's record.
 */
export async function ensurePersonalOrganization(
	db: D1Database,
	user: { id: string; name: string },
): Promise<string> {
	const userId = user.id.trim();
	if (!userId) {
		throw new Error("Cannot create personal organization without a valid user ID.");
	}

	const organizationId = personalOrganizationIdForUser(userId);
	const slug = `${PERSONAL_ORG_SLUG_PREFIX}${userId}`;
	const memberId = `${PERSONAL_MEMBER_ID_PREFIX}${userId}`;
	const name = formatPersonalOrgName(user.name);
	const createdAt = new Date().toISOString();
	const metadata = JSON.stringify({ personal: true });

	await db.batch([
		db
			.prepare(
				'INSERT OR IGNORE INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, ?)',
			)
			.bind(organizationId, name, slug, createdAt, metadata),
		db
			.prepare(
				'INSERT OR IGNORE INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
			)
			.bind(memberId, organizationId, userId, PERSONAL_ORG_ROLE, createdAt),
	]);

	const org = await db
		.prepare('SELECT "id", "slug" FROM "organization" WHERE "id" = ?')
		.bind(organizationId)
		.first<{ id: string; slug: string }>();

	if (!org || org.slug !== slug) {
		throw new Error("Personal organization verification failed due to an ID or slug collision.");
	}

	const membership = await db
		.prepare('SELECT "id", "organizationId", "userId", "role" FROM "member" WHERE "id" = ?')
		.bind(memberId)
		.first<{ id: string; organizationId: string; userId: string; role: string }>();

	if (!membership || membership.organizationId !== organizationId || membership.userId !== userId) {
		throw new Error("Personal organization verification failed due to a membership collision.");
	}

	return organizationId;
}

async function resolveVerifiedActiveOrganizationId(
	db: D1Database,
	userId: string,
	candidateOrgId: string | undefined,
): Promise<string | null> {
	if (candidateOrgId) {
		const verified = await db
			.prepare(
				'SELECT "organizationId" FROM "member" WHERE "organizationId" = ? AND "userId" = ? AND "role" IN (\'admin\', \'member\') LIMIT 1',
			)
			.bind(candidateOrgId, userId)
			.first<{ organizationId: string }>();

		if (verified) {
			return verified.organizationId;
		}
	}

	const personalOrgId = personalOrganizationIdForUser(userId);
	const personalMembership = await db
		.prepare(
			'SELECT "organizationId" FROM "member" WHERE "organizationId" = ? AND "userId" = ? AND "role" IN (\'admin\', \'member\') LIMIT 1',
		)
		.bind(personalOrgId, userId)
		.first<{ organizationId: string }>();

	if (personalMembership) {
		return personalMembership.organizationId;
	}

	const earliestMembership = await db
		.prepare(
			'SELECT "organizationId" FROM "member" WHERE "userId" = ? AND "role" IN (\'admin\', \'member\') ORDER BY "createdAt" ASC, "id" ASC LIMIT 1',
		)
		.bind(userId)
		.first<{ organizationId: string }>();

	return earliestMembership?.organizationId ?? null;
}

/**
 * Creates a request-scoped Better Auth instance bound to the Worker's `env`.
 *
 * `mcp()` is the sole OAuth 2.1 / OIDC provider (do not also add `oauthProvider()`).
 * `cimd()` uses the Workers-safe `fetchClientMetadataResource` from `./cimd-fetch.js`
 * instead of `@better-auth/cimd/node`.
 */
export function createAuth(env: AuthEnv) {
	const { baseURL, resource } = resolveBaseUrlAndResource(env.BETTER_AUTH_URL);
	const secret = requireAuthSecret(env.BETTER_AUTH_SECRET);
	const isHttps = baseURL.startsWith("https://");

	return betterAuth({
		baseURL,
		secret,
		database: env.AUTH_DB,
		trustedOrigins: [baseURL],
		emailAndPassword: {
			enabled: true,
		},
		advanced: {
			useSecureCookies: isHttps,
			defaultCookieAttributes: {
				httpOnly: true,
				sameSite: "lax",
				secure: isHttps,
			},
		},
		databaseHooks: {
			user: {
				create: {
					after: async (user) => {
						try {
							const organizationId = await ensurePersonalOrganization(env.AUTH_DB, {
								id: user.id,
								name: user.name,
							});
							// Better Auth 1.7.32 defers `user.create.after` via `queueAfterTransactionHook`,
							// so during `/api/auth/sign-up/email` the brand-new user's signup session may
							// already be inserted with `activeOrganizationId = NULL`. Since this hook only
							// runs for a newly created user, updating NULL rows for `user.id` cannot touch
							// any existing user or pre-existing session.
							await env.AUTH_DB.prepare(
								'UPDATE "session" SET "activeOrganizationId" = ? WHERE "userId" = ? AND "activeOrganizationId" IS NULL',
							)
								.bind(organizationId, user.id)
								.run();
						} catch (error) {
							console.error("Failed to provision personal organization for new user.", error);
							throw new Error("Unable to complete account setup.", { cause: error });
						}
					},
				},
			},
			session: {
				create: {
					before: async (session) => {
						const candidateOrgId =
							typeof session.activeOrganizationId === "string" &&
							session.activeOrganizationId.length > 0
								? session.activeOrganizationId
								: undefined;
						const activeOrganizationId = await resolveVerifiedActiveOrganizationId(
							env.AUTH_DB,
							session.userId,
							candidateOrgId,
						);

						return {
							data: {
								...session,
								activeOrganizationId,
							},
						};
					},
				},
			},
		},
		plugins: [
			jwt(),
			organization({
				creatorRole: PERSONAL_ORG_ROLE,
			}),
			mcp({
				loginPage: LOGIN_PAGE_PATH,
				consentPage: CONSENT_PAGE_PATH,
				resource,
				postLogin: {
					page: SELECT_ORG_PAGE_PATH,
					shouldRedirect: async ({ user, session }) => {
						const orgId =
							typeof session.activeOrganizationId === "string" &&
							session.activeOrganizationId.length > 0
								? session.activeOrganizationId
								: null;
						if (!orgId) {
							return true;
						}
						const membership = await verifyUserMembership(env.AUTH_DB, user.id, orgId);
						return !membership || !parseCompanyRole(membership.role);
					},
					consentReferenceId: async ({ user, session }) => {
						const orgId =
							typeof session.activeOrganizationId === "string" &&
							session.activeOrganizationId.length > 0
								? session.activeOrganizationId
								: null;
						if (!orgId) {
							throw new Error("An active organization is required for OAuth consent.");
						}
						const membership = await verifyUserMembership(env.AUTH_DB, user.id, orgId);
						if (!membership || !parseCompanyRole(membership.role)) {
							throw new Error("Valid membership in the active organization is required.");
						}
						return membership.organizationId;
					},
				},
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId) {
						throw new Error("Authorized user and organization are required to issue a token.");
					}
					const membership = await verifyUserMembership(env.AUTH_DB, user.id, referenceId);
					if (!membership || !parseCompanyRole(membership.role)) {
						throw new Error("User does not have a valid role in the authorized organization.");
					}
					return { orgId: membership.organizationId };
				},
			}),
			cimd({
				fetchClientMetadataResource: createFetchClientMetadataResource(baseURL),
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	});
}

export type AuthInstance = ReturnType<typeof createAuth>;
