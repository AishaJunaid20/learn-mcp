import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import type { AuthEnv } from "../src/auth.ts";
import { createAuth, personalOrganizationIdForUser } from "../src/auth.ts";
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

async function callWorker(path: string, init: RequestInit = {}): Promise<Response> {
	return worker.fetch(new Request(`${LOCAL_ORIGIN}${path}`, init), makeTestEnv(), noopCtx);
}

async function createUser(name: string, email: string, password: string) {
	const res = await callWorker("/api/auth/sign-up/email", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: LOCAL_ORIGIN,
		},
		body: JSON.stringify({ name, email, password }),
	});
	expect(res.status).toBe(200);
	const cookie = extractCookiePair(res);
	const payload = await res.json<{ user: { id: string }; token: string }>();
	return { userId: payload.user.id, token: payload.token, cookie };
}

beforeAll(async () => {
	await env.AUTH_DB.batch(SCHEMA_STATEMENTS.map((sql) => env.AUTH_DB.prepare(sql)));
	await import("../src/auth.ts");
}, 20_000);

describe("secure organization selection", () => {
	it("redirects unauthenticated GET and rejects unauthenticated POST", async () => {
		const getRes = await callWorker("/select-organization");
		expect(getRes.status).toBe(302);
		expect(getRes.headers.get("location")).toBe("/login");
		expect(getRes.headers.get("cache-control")).toBe("no-store");

		const postRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: "org-any" }),
		});
		expect(postRes.status).toBe(401);
	});

	it("returns 405 for unsupported HTTP methods", async () => {
		const res = await callWorker("/select-organization", { method: "DELETE" });
		expect(res.status).toBe(405);
		expect(res.headers.get("allow")).toBe("GET, POST");
	});

	it("enforces exact Origin, JSON Content-Type, and request body size limit on POST", async () => {
		const alice = await createUser("Origin Alice", "origin-alice@example.com", "strong-pass-1111");

		const missingOrigin = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: personalOrganizationIdForUser(alice.userId) }),
		});
		expect(missingOrigin.status).toBe(403);

		const crossOrigin = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: "https://evil.example.com",
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: personalOrganizationIdForUser(alice.userId) }),
		});
		expect(crossOrigin.status).toBe(403);

		const wrongContentType = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "text/plain",
			},
			body: JSON.stringify({ organizationId: personalOrganizationIdForUser(alice.userId) }),
		});
		expect(wrongContentType.status).toBe(415);

		const oversized = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: "x".repeat(2048) }),
		});
		expect(oversized.status).toBe(413);
	});

	it("lists only member organizations with HTML escaping and allows valid switching while rejecting unauthorized selections safely", async () => {
		const alice = await createUser("Alice Org", "alice-org@example.com", "strong-pass-2222");
		const bob = await createUser("Bob SecretOrg", "bob-org@example.com", "strong-pass-3333");
		const alicePersonalOrgId = personalOrganizationIdForUser(alice.userId);
		const bobPersonalOrgId = personalOrganizationIdForUser(bob.userId);
		const sharedOrgId = "org-shared-xss-test";
		const now = new Date().toISOString();

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare(
				'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
			).bind(sharedOrgId, "<script>alert(1)</script> Team", "shared-team", now),
			env.AUTH_DB.prepare(
				'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
			).bind("member-alice-shared", sharedOrgId, alice.userId, "member", now),
		]);

		const pageRes = await callWorker("/select-organization", {
			headers: { Cookie: alice.cookie },
		});
		expect(pageRes.status).toBe(200);
		expect(pageRes.headers.get("content-type")).toContain("text/html");
		expect(pageRes.headers.get("cache-control")).toBe("no-store");
		expect(pageRes.headers.get("x-frame-options")).toBe("DENY");
		expect(pageRes.headers.get("content-security-policy")).toContain("script-src 'nonce-");
		expect(pageRes.headers.get("content-security-policy")).not.toContain("unsafe-inline");

		const html = await pageRes.text();
		expect(html).toContain(alicePersonalOrgId);
		expect(html).toContain(sharedOrgId);
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Team");
		expect(html).not.toContain("<script>alert(1)</script>");
		expect(html).not.toContain(bobPersonalOrgId);
		expect(html).not.toContain("Bob SecretOrg");

		// Reject extra untrusted client fields (role, userId) and malformed JSON.
		const extraFieldRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: sharedOrgId, role: "admin" }),
		});
		expect(extraFieldRes.status).toBe(400);

		const badJsonRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: "{not-json",
		});
		expect(badJsonRes.status).toBe(400);

		// Attempting to select Bob's org or a missing org returns 403 and preserves activeOrganizationId.
		const bobSelectRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: bobPersonalOrgId }),
		});
		expect(bobSelectRes.status).toBe(403);

		const missingSelectRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: "org-does-not-exist" }),
		});
		expect(missingSelectRes.status).toBe(403);

		const sessionAfterRejected = await env.AUTH_DB.prepare(
			'SELECT "token", "activeOrganizationId" FROM "session" WHERE "userId" = ?',
		)
			.bind(alice.userId)
			.first<{ token: string; activeOrganizationId: string | null }>();
		expect(sessionAfterRejected?.activeOrganizationId).toBe(alicePersonalOrgId);
		expect(sessionAfterRejected?.token).toBe(alice.token);

		// Valid switch to shared org succeeds and preserves session token and other memberships.
		const switchRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: alice.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json; charset=utf-8",
			},
			body: JSON.stringify({ organizationId: sharedOrgId }),
		});
		expect(switchRes.status).toBe(200);
		expect(switchRes.headers.get("cache-control")).toBe("no-store");
		const switchJson = await switchRes.json<{ activeOrganizationId: string; role: string }>();
		expect(switchJson).toEqual({
			activeOrganizationId: sharedOrgId,
			role: "member",
		});

		const sessionAfterSwitch = await env.AUTH_DB.prepare(
			'SELECT "token", "activeOrganizationId" FROM "session" WHERE "userId" = ?',
		)
			.bind(alice.userId)
			.first<{ token: string; activeOrganizationId: string | null }>();
		expect(sessionAfterSwitch?.token).toBe(alice.token);
		expect(sessionAfterSwitch?.activeOrganizationId).toBe(sharedOrgId);

		const memberCount = await env.AUTH_DB.prepare(
			'SELECT count(*) AS count FROM "member" WHERE "userId" = ?',
		)
			.bind(alice.userId)
			.first<{ count: number }>();
		expect(memberCount?.count).toBe(2);

		const auth = createAuth(makeTestEnv());
		const activeMember = await auth.api.getActiveMember({
			headers: new Headers({ Cookie: alice.cookie }),
		});
		expect(activeMember?.organizationId).toBe(sharedOrgId);
		expect(activeMember?.role).toBe("member");
	});

	it("excludes and rejects invalid organization roles (owner, empty, superadmin) on GET, POST, and session auto-selection", async () => {
		const carol = await createUser("Carol Roles", "carol-roles@example.com", "strong-pass-12345");
		const carolPersonalOrgId = personalOrganizationIdForUser(carol.userId);
		const now = new Date().toISOString();
		const invalidCases = [
			{ id: "org-role-owner", name: "Owner Role Org", slug: "owner-role-org", role: "owner" },
			{ id: "org-role-empty", name: "Empty Role Org", slug: "empty-role-org", role: "" },
			{
				id: "org-role-superadmin",
				name: "Superadmin Role Org",
				slug: "superadmin-role-org",
				role: "superadmin",
			},
		];

		await env.AUTH_DB.batch(
			invalidCases.flatMap((item) => [
				env.AUTH_DB.prepare(
					'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
				).bind(item.id, item.name, item.slug, now),
				env.AUTH_DB.prepare(
					'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
				).bind(`mem-${item.id}`, item.id, carol.userId, item.role, now),
			]),
		);

		// GET /select-organization omits all invalid-role organizations
		const getRes = await callWorker("/select-organization", {
			headers: { Cookie: carol.cookie },
		});
		expect(getRes.status).toBe(200);
		const html = await getRes.text();
		expect(html).toContain(carolPersonalOrgId);
		for (const item of invalidCases) {
			expect(html, item.role).not.toContain(item.id);
			expect(html, item.role).not.toContain(item.name);
		}

		// POST /select-organization rejects all invalid-role organizations with 403 and preserves activeOrganizationId
		for (const item of invalidCases) {
			const postRes = await callWorker("/select-organization", {
				method: "POST",
				headers: {
					Cookie: carol.cookie,
					Origin: LOCAL_ORIGIN,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ organizationId: item.id }),
			});
			expect(postRes.status, `role=${item.role}`).toBe(403);
		}

		const sessionRow = await env.AUTH_DB.prepare(
			'SELECT "activeOrganizationId" FROM "session" WHERE "userId" = ?',
		)
			.bind(carol.userId)
			.first<{ activeOrganizationId: string | null }>();
		expect(sessionRow?.activeOrganizationId).toBe(carolPersonalOrgId);

		// Session auto-selection skips invalid-role memberships when personal org role is invalid
		await env.AUTH_DB.prepare(
			'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind("owner", carolPersonalOrgId, carol.userId)
			.run();
		const loginRes = await callWorker("/api/auth/sign-in/email", {
			method: "POST",
			headers: {
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				email: "carol-roles@example.com",
				password: "strong-pass-12345",
			}),
		});
		expect(loginRes.status).toBe(200);
		const newSessionCookie = extractCookiePair(loginRes);
		const newSessionRes = await callWorker("/api/auth/get-session", {
			headers: { Cookie: newSessionCookie },
		});
		expect(newSessionRes.status).toBe(200);
		const newSessionJson = await newSessionRes.json<{
			session?: { activeOrganizationId?: string | null };
		}>();
		expect(newSessionJson.session?.activeOrganizationId ?? null).toBeNull();
	});
});
