import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import type { AuthEnv } from "../src/auth.ts";
import {
	createAuth,
	ensurePersonalOrganization,
	personalOrganizationIdForUser,
} from "../src/auth.ts";
import worker from "../src/index.ts";

const LOCAL_ORIGIN = "http://localhost:5173";
const TEST_AUTH_SECRET = "test-only-auth-secret-not-for-production-use-012345";

const SCHEMA_STATEMENTS = [
	'create table if not exists "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null)',
	'create table if not exists "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade, "activeOrganizationId" text)',
	'create table if not exists "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null)',
	'create table if not exists "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null)',
	'create table if not exists "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" date not null, "expiresAt" date, "alg" text, "crv" text)',
	'create table if not exists "organization" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "logo" text, "createdAt" date not null, "metadata" text)',
	'create table if not exists "member" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "role" text not null, "createdAt" date not null)',
	'create table if not exists "invitation" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "email" text not null, "role" text, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "inviterId" text not null references "user" ("id") on delete cascade)',
	'create table if not exists "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text)',
	'create table if not exists "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" date, "updatedAt" date, "policyVersion" integer, "metadata" text)',
	'create table if not exists "oauthClientResource" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "resourceId" text not null references "oauthResource" ("identifier") on delete cascade, "metadata" text, "createdAt" date)',
	'create table if not exists "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "rotatedAt" date, "rotationReplayResponse" text, "rotationReplayExpiresAt" date, "authTime" date, "confirmation" text, "scopes" text not null)',
	'create table if not exists "oauthAccessToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "confirmation" text, "scopes" text not null)',
	'create table if not exists "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" date not null, "updatedAt" date not null)',
	'create table if not exists "oauthClientAssertion" ("id" text not null primary key, "expiresAt" date not null)',
];

class StubSpan {
	get isTraced(): boolean {
		return false;
	}
	spanContext(): TracingSpanContext {
		return { traceId: "", spanId: "", traceFlags: 0 };
	}
	setAttribute(): this {
		return this;
	}
	setAttributes(): this {
		return this;
	}
	recordException(): void {}
	updateName(): this {
		return this;
	}
	setStatus(): this {
		return this;
	}
	end(): void {}
	addLink(): this {
		return this;
	}
	addLinks(): this {
		return this;
	}
}

const noopCtx: ExecutionContext = {
	waitUntil() {},
	passThroughOnException() {},
	props: {},
	exports,
	mapVirtualHost: () => "",
	abort() {},
	tracing: {
		enterSpan: (_name, callback, ...args) => callback(new StubSpan(), ...args),
		startActiveSpan: (_name, callback, ...args) => callback(new StubSpan(), ...args),
		startSpan: () => new StubSpan(),
		getActiveSpan: () => undefined,
		withActiveSpan: (_span, callback, ...args) => callback(...args),
		Span: StubSpan,
	},
};

function makeTestEnv(): AuthEnv {
	return {
		AUTH_DB: env.AUTH_DB,
		BETTER_AUTH_URL: LOCAL_ORIGIN,
		BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
	};
}

function extractCookiePair(response: Response): string {
	const setCookie = response.headers.get("set-cookie");
	if (!setCookie) {
		throw new Error("Expected Set-Cookie header in auth response");
	}
	return setCookie.split(";")[0] ?? "";
}

interface SignUpBody {
	name: string;
	email: string;
	password: string;
	organizationId?: string;
	activeOrganizationId?: string;
	role?: string;
}

async function signUp(body: SignUpBody): Promise<Response> {
	const request = new Request(`${LOCAL_ORIGIN}/api/auth/sign-up/email`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: LOCAL_ORIGIN,
		},
		body: JSON.stringify(body),
	});
	return worker.fetch(request, makeTestEnv(), noopCtx);
}

beforeAll(async () => {
	await env.AUTH_DB.batch(SCHEMA_STATEMENTS.map((sql) => env.AUTH_DB.prepare(sql)));
	await import("../src/auth.ts");
}, 20_000);

describe("personal organization creation", () => {
	it("creates a personal organization with admin role on first signup and sets activeOrganizationId", async () => {
		const res = await signUp({
			name: "Nadia Khan",
			email: "nadia@example.com",
			password: "strong-test-password-123",
		});

		expect(res.status).toBe(200);
		const cookie = extractCookiePair(res);
		const payload = await res.json<{ user: { id: string; name: string } }>();
		const userId = payload.user.id;
		const expectedOrgId = personalOrganizationIdForUser(userId);

		const orgRows = await env.AUTH_DB.prepare(
			'SELECT "id", "name", "slug", "metadata" FROM "organization" WHERE "id" = ?',
		)
			.bind(expectedOrgId)
			.all<{ id: string; name: string; slug: string; metadata: string }>();
		expect(orgRows.results).toHaveLength(1);
		expect(orgRows.results[0]).toMatchObject({
			id: expectedOrgId,
			name: "Nadia Khan's Organization",
			slug: `personal-${userId}`,
		});

		const memberRows = await env.AUTH_DB.prepare(
			'SELECT "id", "organizationId", "userId", "role" FROM "member" WHERE "userId" = ?',
		)
			.bind(userId)
			.all<{ id: string; organizationId: string; userId: string; role: string }>();
		expect(memberRows.results).toHaveLength(1);
		expect(memberRows.results[0]).toMatchObject({
			organizationId: expectedOrgId,
			userId,
			role: "admin",
		});

		const sessionRows = await env.AUTH_DB.prepare(
			'SELECT "activeOrganizationId" FROM "session" WHERE "userId" = ?',
		)
			.bind(userId)
			.all<{ activeOrganizationId: string | null }>();
		expect(sessionRows.results).toHaveLength(1);
		expect(sessionRows.results[0]?.activeOrganizationId).toBe(expectedOrgId);

		// Verify Better Auth's organization plugin APIs read the records cleanly.
		const auth = createAuth(makeTestEnv());
		const headers = new Headers({ Cookie: cookie });
		const orgs = await auth.api.listOrganizations({ headers });
		expect(orgs.map((org) => org.id)).toEqual([expectedOrgId]);
		const activeMember = await auth.api.getActiveMember({ headers });
		expect(activeMember?.organizationId).toBe(expectedOrgId);
		expect(activeMember?.role).toBe("admin");
	});

	it("prevents duplicate organization and member records on repeated and concurrent calls", async () => {
		const userId = "user-idempotent-1";
		const now = new Date().toISOString();
		await env.AUTH_DB.prepare(
			'INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)',
		)
			.bind(userId, "Tariq Test", "tariq@example.com", now, now)
			.run();

		const results = await Promise.all([
			ensurePersonalOrganization(env.AUTH_DB, { id: userId, name: "Tariq Test" }),
			ensurePersonalOrganization(env.AUTH_DB, { id: userId, name: "Tariq Test" }),
			ensurePersonalOrganization(env.AUTH_DB, { id: userId, name: "Tariq Test" }),
		]);

		const expectedOrgId = personalOrganizationIdForUser(userId);
		expect(results).toEqual([expectedOrgId, expectedOrgId, expectedOrgId]);

		const orgCount = await env.AUTH_DB.prepare(
			'SELECT count(*) AS count FROM "organization" WHERE "id" = ?',
		)
			.bind(expectedOrgId)
			.first<{ count: number }>();
		const memberCount = await env.AUTH_DB.prepare(
			'SELECT count(*) AS count FROM "member" WHERE "userId" = ?',
		)
			.bind(userId)
			.first<{ count: number }>();
		expect(orgCount?.count).toBe(1);
		expect(memberCount?.count).toBe(1);
	});

	it("ignores client-supplied organizationId, role, and activeOrganizationId on signup", async () => {
		const res = await signUp({
			name: "Sana Spoof",
			email: "sana@example.com",
			password: "strong-test-password-456",
			organizationId: "org-victim-999",
			activeOrganizationId: "org-victim-999",
			role: "owner",
		});

		expect(res.status).toBe(200);
		const payload = await res.json<{ user: { id: string } }>();
		const userId = payload.user.id;
		const expectedOrgId = personalOrganizationIdForUser(userId);

		const memberRows = await env.AUTH_DB.prepare(
			'SELECT "organizationId", "role" FROM "member" WHERE "userId" = ?',
		)
			.bind(userId)
			.all<{ organizationId: string; role: string }>();
		expect(memberRows.results).toEqual([{ organizationId: expectedOrgId, role: "admin" }]);

		const sessionRow = await env.AUTH_DB.prepare(
			'SELECT "activeOrganizationId" FROM "session" WHERE "userId" = ?',
		)
			.bind(userId)
			.first<{ activeOrganizationId: string | null }>();
		expect(sessionRow?.activeOrganizationId).toBe(expectedOrgId);
	});

	it("fails safely on organization ID or slug collision without accepting another user's record", async () => {
		const otherUserId = "user-other-1";
		const victimUserId = "user-collision-1";
		const collidingOrgId = personalOrganizationIdForUser(victimUserId);
		const now = new Date().toISOString();

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare(
				'INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)',
			).bind(otherUserId, "Other User", "other@example.com", now, now),
			env.AUTH_DB.prepare(
				'INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)',
			).bind(victimUserId, "Victim User", "victim@example.com", now, now),
			env.AUTH_DB.prepare(
				'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, ?)',
			).bind(collidingOrgId, "Other Org", "different-slug-collision", now, null),
		]);

		await expect(
			ensurePersonalOrganization(env.AUTH_DB, { id: victimUserId, name: "Victim User" }),
		).rejects.toThrow("collision");
	});

	it("fails safely on membership ID collision owned by another user", async () => {
		const ownerUserId = "user-mem-owner-1";
		const targetUserId = "user-mem-target-1";
		const targetOrgId = personalOrganizationIdForUser(targetUserId);
		const targetMemberId = `member_personal_${targetUserId}`;
		const now = new Date().toISOString();

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare(
				'INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)',
			).bind(ownerUserId, "Owner", "mem-owner@example.com", now, now),
			env.AUTH_DB.prepare(
				'INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)',
			).bind(targetUserId, "Target", "mem-target@example.com", now, now),
			env.AUTH_DB.prepare(
				'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, ?)',
			).bind(targetOrgId, "Target Org", `personal-${targetUserId}`, now, null),
			env.AUTH_DB.prepare(
				'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
			).bind(targetMemberId, targetOrgId, ownerUserId, "admin", now),
		]);

		await expect(
			ensurePersonalOrganization(env.AUTH_DB, { id: targetUserId, name: "Target" }),
		).rejects.toThrow("membership collision");
	});

	it("rolls back organization insert when member insert fails inside the D1 batch", async () => {
		const missingUserId = "user-does-not-exist-rollback";
		const orgId = personalOrganizationIdForUser(missingUserId);

		await expect(
			ensurePersonalOrganization(env.AUTH_DB, { id: missingUserId, name: "Ghost" }),
		).rejects.toThrow();

		const org = await env.AUTH_DB.prepare('SELECT "id" FROM "organization" WHERE "id" = ?')
			.bind(orgId)
			.first<{ id: string }>();
		expect(org).toBeNull();

		const member = await env.AUTH_DB.prepare('SELECT "id" FROM "member" WHERE "userId" = ?')
			.bind(missingUserId)
			.first<{ id: string }>();
		expect(member).toBeNull();
	});

	it("preserves existing users and existing sessions without rewriting their records", async () => {
		const legacyUserId = "user-legacy-1";
		const legacySessionId = "session-legacy-1";
		const legacyToken = "legacy-token-value-1";
		const createdAt = "2026-01-01T00:00:00.000Z";
		const expiresAt = "2027-01-01T00:00:00.000Z";

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare(
				'INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 1, ?, ?)',
			).bind(legacyUserId, "Legacy User", "legacy@example.com", createdAt, createdAt),
			env.AUTH_DB.prepare(
				'INSERT INTO "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId", "activeOrganizationId") VALUES (?, ?, ?, ?, ?, ?, ?)',
			).bind(
				legacySessionId,
				expiresAt,
				legacyToken,
				createdAt,
				createdAt,
				legacyUserId,
				"legacy-org-id",
			),
		]);

		const userBefore = await env.AUTH_DB.prepare('SELECT * FROM "user" WHERE "id" = ?')
			.bind(legacyUserId)
			.first();
		const sessionBefore = await env.AUTH_DB.prepare('SELECT * FROM "session" WHERE "id" = ?')
			.bind(legacySessionId)
			.first();

		// Trigger a new unrelated signup; legacy user and session must remain untouched.
		const res = await signUp({
			name: "New User",
			email: "new-user-after-legacy@example.com",
			password: "strong-test-password-789",
		});
		expect(res.status).toBe(200);

		const userAfter = await env.AUTH_DB.prepare('SELECT * FROM "user" WHERE "id" = ?')
			.bind(legacyUserId)
			.first();
		const sessionAfter = await env.AUTH_DB.prepare('SELECT * FROM "session" WHERE "id" = ?')
			.bind(legacySessionId)
			.first();
		expect(userAfter).toEqual(userBefore);
		expect(sessionAfter).toEqual(sessionBefore);

		const legacyMemberships = await env.AUTH_DB.prepare(
			'SELECT count(*) AS count FROM "member" WHERE "userId" = ?',
		)
			.bind(legacyUserId)
			.first<{ count: number }>();
		expect(legacyMemberships?.count).toBe(0);
	});
});
