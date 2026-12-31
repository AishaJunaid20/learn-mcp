import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import worker from "../src/index.ts";
import type { AuthEnv } from "../src/auth.ts";

const LOCAL_ORIGIN = "http://localhost:5173";
const HTTPS_ORIGIN = "https://example.com";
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

function makeTestEnv(origin: string): AuthEnv {
	return {
		AUTH_DB: env.AUTH_DB,
		BETTER_AUTH_URL: origin,
		BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
	};
}

// Minimal typed stub for auth/page routes, which do not access ExecutionContext.
// Unauthenticated /mcp is tested through `exports.default.fetch` so it gets the real runtime ctx.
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

function extractCookiePair(response: Response): string {
	const setCookie = response.headers.get("set-cookie");
	if (!setCookie) {
		throw new Error("Expected Set-Cookie header in auth response");
	}
	return setCookie.split(";")[0] ?? "";
}

async function callWorker(
	origin: string,
	path: string,
	init: RequestInit = {},
): Promise<Response> {
	const request = new Request(`${origin}${path}`, init);
	return worker.fetch(request, makeTestEnv(origin), noopCtx);
}

beforeAll(async () => {
	await env.AUTH_DB.batch(SCHEMA_STATEMENTS.map((sql) => env.AUTH_DB.prepare(sql)));
	await import("../src/auth.ts");
}, 20_000);

describe("auth pages and email/password flow", () => {
	it("serves login and signup HTML pages with security headers and CSP nonce", async () => {
		const loginRes = await callWorker(LOCAL_ORIGIN, "/login");
		expect(loginRes.status).toBe(200);
		expect(loginRes.headers.get("content-type")).toContain("text/html");
		expect(loginRes.headers.get("cache-control")).toBe("no-store");
		expect(loginRes.headers.get("x-content-type-options")).toBe("nosniff");
		expect(loginRes.headers.get("x-frame-options")).toBe("DENY");
		expect(loginRes.headers.get("content-security-policy")).toContain("script-src 'nonce-");
		expect(loginRes.headers.get("content-security-policy")).not.toContain("unsafe-inline");
		const loginHtml = await loginRes.text();
		expect(loginHtml).toContain("/api/auth/sign-in/email");
		expect(loginHtml).toContain('href="/signup"');
		expect(loginHtml).not.toContain(TEST_AUTH_SECRET);

		const signupRes = await callWorker(LOCAL_ORIGIN, "/signup");
		expect(signupRes.status).toBe(200);
		const signupHtml = await signupRes.text();
		expect(signupHtml).toContain("/api/auth/sign-up/email");
		expect(signupHtml).toContain('href="/login"');
		expect(signupHtml).not.toContain(TEST_AUTH_SECRET);
	});

	it("returns 405 for unsupported HTTP methods on login and signup pages", async () => {
		const res = await callWorker(LOCAL_ORIGIN, "/login", { method: "POST" });
		expect(res.status).toBe(405);
		expect(res.headers.get("allow")).toBe("GET");
	});

	it("rejects invalid signup input safely", async () => {
		const shortPassword = await callWorker(LOCAL_ORIGIN, "/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: LOCAL_ORIGIN,
			},
			body: JSON.stringify({
				name: "Short Password",
				email: "short@example.com",
				password: "123",
			}),
		});

		expect(shortPassword.status).toBeGreaterThanOrEqual(400);
		expect(shortPassword.status).toBeLessThan(500);
		expect(shortPassword.headers.get("set-cookie")).toBeNull();
	});

	it("supports signup, signed-in page rendering, logout, login, and wrong-password rejection", async () => {
		const email = "alice@example.com";
		const password = "correct-horse-battery-staple";

		const signupRes = await callWorker(LOCAL_ORIGIN, "/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: LOCAL_ORIGIN,
			},
			body: JSON.stringify({
				name: "Alice Example",
				email,
				password,
			}),
		});

		expect(signupRes.status).toBe(200);
		const signupCookieHeader = signupRes.headers.get("set-cookie") ?? "";
		expect(signupCookieHeader.toLowerCase()).toContain("httponly");
		expect(signupCookieHeader.toLowerCase()).toContain("samesite=lax");
		expect(signupCookieHeader.toLowerCase()).not.toContain("; secure");

		const cookie = extractCookiePair(signupRes);

		const sessionRes = await callWorker(LOCAL_ORIGIN, "/api/auth/get-session", {
			headers: { Cookie: cookie },
		});
		expect(sessionRes.status).toBe(200);
		const sessionJson = await sessionRes.json<{
			user?: { email?: string; name?: string };
		} | null>();
		expect(sessionJson?.user?.email).toBe(email);
		expect(sessionJson?.user?.name).toBe("Alice Example");

		const signedInPage = await callWorker(LOCAL_ORIGIN, "/login", {
			headers: { Cookie: cookie },
		});
		expect(signedInPage.status).toBe(200);
		const signedInHtml = await signedInPage.text();
		expect(signedInHtml).toContain("Signed in");
		expect(signedInHtml).toContain("Alice Example");
		expect(signedInHtml).toContain("alice@example.com");
		expect(signedInHtml).toContain("/api/auth/sign-out");

		const logoutRes = await callWorker(LOCAL_ORIGIN, "/api/auth/sign-out", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: LOCAL_ORIGIN,
				Cookie: cookie,
			},
			body: JSON.stringify({}),
		});
		expect(logoutRes.status).toBe(200);

		const afterLogoutRes = await callWorker(LOCAL_ORIGIN, "/api/auth/get-session", {
			headers: { Cookie: cookie },
		});
		expect(afterLogoutRes.status).toBe(200);
		expect(await afterLogoutRes.json()).toBeNull();

		const badLogin = await callWorker(LOCAL_ORIGIN, "/api/auth/sign-in/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: LOCAL_ORIGIN,
			},
			body: JSON.stringify({
				email,
				password: "wrong-password-1234",
			}),
		});
		expect(badLogin.status).toBe(401);
		expect(badLogin.headers.get("set-cookie")).toBeNull();
		const badLoginText = await badLogin.text();
		expect(badLoginText).not.toContain(TEST_AUTH_SECRET);

		const goodLogin = await callWorker(LOCAL_ORIGIN, "/api/auth/sign-in/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: LOCAL_ORIGIN,
			},
			body: JSON.stringify({
				email,
				password,
			}),
		});
		expect(goodLogin.status).toBe(200);
		expect(extractCookiePair(goodLogin)).toContain("=");
	});

	it("sets the Secure cookie flag when BETTER_AUTH_URL uses HTTPS", async () => {
		const res = await callWorker(HTTPS_ORIGIN, "/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: HTTPS_ORIGIN,
			},
			body: JSON.stringify({
				name: "Bob HTTPS",
				email: "bob@example.com",
				password: "another-strong-password-99",
			}),
		});

		expect(res.status).toBe(200);
		const setCookie = (res.headers.get("set-cookie") ?? "").toLowerCase();
		expect(setCookie).toContain("secure");
		expect(setCookie).toContain("httponly");
		expect(setCookie).toContain("samesite=lax");
	});

	it("rejects unauthenticated /mcp with 401 and WWW-Authenticate challenge", async () => {
		const mcpRes = await callWorker(HTTPS_ORIGIN, "/mcp", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				"MCP-Protocol-Version": "2026-07-28",
				"Mcp-Method": "tools/list",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method: "tools/list",
				params: {
					_meta: {
						"io.modelcontextprotocol/protocolVersion": "2026-07-28",
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		});

		expect(mcpRes.status).toBe(401);
		expect(mcpRes.headers.get("www-authenticate")).toContain("resource_metadata");
	});
});
