import { env, exports } from "cloudflare:workers";
import { makeSignature } from "better-auth/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import type { AuthEnv } from "../src/auth.ts";
import { createConsentContext, personalOrganizationIdForUser } from "../src/auth.ts";
import worker, { validateConsentRedirectUrl } from "../src/index.ts";

const LOCAL_ORIGIN = "http://localhost:5173";
const EXPECTED_ISSUER = `${LOCAL_ORIGIN}/api/auth`;
const TEST_AUTH_SECRET = "test-only-auth-secret-not-for-production-use-012345";
const HTTPS_CALLBACK = "https://client.example.com/oauth/callback?tenant=demo";
const LOCALHOST_CALLBACK = "http://localhost:3000/cb?mode=dev";
const NATIVE_CALLBACK = "com.example.app:/oauth/callback?app=1";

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
	const payload = await res.json<{ user: { id: string } }>();
	const session = await env.AUTH_DB.prepare('SELECT "id" FROM "session" WHERE "userId" = ?')
		.bind(payload.user.id)
		.first<{ id: string }>();
	if (!session) {
		throw new Error("Expected session row for created user");
	}
	return { userId: payload.user.id, sessionId: session.id, cookie };
}

async function loginUser(email: string, password: string) {
	const res = await callWorker("/api/auth/sign-in/email", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: LOCAL_ORIGIN,
		},
		body: JSON.stringify({ email, password }),
	});
	expect(res.status).toBe(200);
	return extractCookiePair(res);
}

async function registerClient(input: {
	clientId: string;
	name: string;
	redirectUris: Array<string>;
	applicationType?: "web" | "native";
	uri?: string | null;
	disabled?: number;
}) {
	const now = new Date().toISOString();
	const resourceIdentifier = `${LOCAL_ORIGIN}/mcp`;
	await env.AUTH_DB.batch([
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO "oauthResource" (
				"id", "identifier", "name", "createdAt", "updatedAt"
			) VALUES (?, ?, ?, ?, ?)`,
		).bind("res_local_mcp", resourceIdentifier, "MCP Server", now, now),
		env.AUTH_DB.prepare(
			`INSERT INTO "oauthClient" (
				"id", "clientId", "disabled", "skipConsent", "redirectUris",
				"tokenEndpointAuthMethod", "applicationType", "grantTypes",
				"responseTypes", "requirePKCE", "name", "uri", "createdAt", "updatedAt"
			) VALUES (?, ?, ?, 0, ?, 'none', ?, '["authorization_code"]', '["code"]', 1, ?, ?, ?, ?)`,
		).bind(
			`rec_${input.clientId}`,
			input.clientId,
			input.disabled ?? 0,
			JSON.stringify(input.redirectUris),
			input.applicationType ?? "web",
			input.name,
			input.uri ?? null,
			now,
			now,
		),
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO "oauthClientResource" (
				"id", "clientId", "resourceId", "createdAt"
			) VALUES (?, ?, ?, ?)`,
		).bind(`cr_${input.clientId}`, input.clientId, resourceIdentifier, now),
	]);
}

async function getSignedOAuthQuery(input: {
	cookie: string;
	clientId: string;
	redirectUri: string;
	state?: string;
	scope?: string;
}): Promise<string> {
	const params = new URLSearchParams({
		response_type: "code",
		client_id: input.clientId,
		redirect_uri: input.redirectUri,
		scope: input.scope ?? "openid profile",
		code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
		code_challenge_method: "S256",
		resource: `${LOCAL_ORIGIN}/mcp`,
	});
	if (input.state !== undefined) {
		params.set("state", input.state);
	}
	const res = await callWorker(`/api/auth/oauth2/authorize?${params.toString()}`, {
		headers: { Cookie: input.cookie },
		redirect: "manual",
	});
	expect(res.status).toBe(302);
	const location = res.headers.get("location") ?? "";
	expect(location).toContain("/consent?");
	return location.slice(location.indexOf("?") + 1);
}

function extractHiddenValue(html: string, id: string): string {
	const match = html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`));
	if (!match?.[1]) {
		throw new Error(`Expected hidden input ${id}`);
	}
	return match[1]
		.replaceAll("&amp;", "&")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'");
}

async function openConsent(cookie: string, oauthQuery: string) {
	const pageRes = await callWorker(`/consent?${oauthQuery}`, {
		headers: { Cookie: cookie },
	});
	expect(pageRes.status).toBe(200);
	const html = await pageRes.text();
	return {
		pageRes,
		html,
		oauthQuery: extractHiddenValue(html, "oauth-query"),
		consentContext: extractHiddenValue(html, "consent-context"),
	};
}

async function postConsent(
	cookie: string,
	body: { accept: boolean; oauth_query: string; consent_context: string },
	extraHeaders: Record<string, string> = {},
) {
	return callWorker("/consent", {
		method: "POST",
		headers: {
			Cookie: cookie,
			Origin: LOCAL_ORIGIN,
			"Content-Type": "application/json",
			...extraHeaders,
		},
		body: JSON.stringify(body),
	});
}

async function signTamperedQuery(params: URLSearchParams, secret: string): Promise<string> {
	const sorted = new URLSearchParams([...params.entries()].sort(([a], [b]) => a.localeCompare(b)));
	const sig = await makeSignature(sorted.toString(), secret);
	params.set("sig", sig);
	return params.toString();
}

beforeAll(async () => {
	await env.AUTH_DB.batch(SCHEMA_STATEMENTS.map((sql) => env.AUTH_DB.prepare(sql)));
	await import("../src/auth.ts");
}, 20_000);

describe("validateConsentRedirectUrl (M2 + L1)", () => {
	it("accepts exact registered HTTPS, localhost, and native-app callbacks with valid response params", () => {
		const httpsQuery = new URLSearchParams({
			redirect_uri: HTTPS_CALLBACK,
			state: "s1",
		}).toString();
		expect(
			validateConsentRedirectUrl(
				`https://client.example.com/oauth/callback?tenant=demo&code=abc&state=s1&iss=${encodeURIComponent(EXPECTED_ISSUER)}`,
				httpsQuery,
				LOCAL_ORIGIN,
				{ expectedAction: "approve" },
			),
		).not.toBeNull();
		expect(
			validateConsentRedirectUrl(
				`https://client.example.com/oauth/callback?tenant=demo&error=access_denied&error_description=User+denied+access&state=s1&iss=${encodeURIComponent(EXPECTED_ISSUER)}`,
				httpsQuery,
				LOCAL_ORIGIN,
				{ expectedAction: "deny" },
			),
		).not.toBeNull();

		// Request without state accepts response without state.
		const noStateQuery = new URLSearchParams({ redirect_uri: HTTPS_CALLBACK }).toString();
		expect(
			validateConsentRedirectUrl(
				`https://client.example.com/oauth/callback?tenant=demo&code=abc&iss=${encodeURIComponent(EXPECTED_ISSUER)}`,
				noStateQuery,
				LOCAL_ORIGIN,
				{ expectedAction: "approve" },
			),
		).not.toBeNull();

		const localQuery = new URLSearchParams({
			redirect_uri: LOCALHOST_CALLBACK,
			state: "s2",
		}).toString();
		expect(
			validateConsentRedirectUrl(
				"http://localhost:3000/cb?mode=dev&code=xyz&state=s2",
				localQuery,
				LOCAL_ORIGIN,
				{ expectedAction: "approve" },
			),
		).not.toBeNull();

		const nativeQuery = new URLSearchParams({
			redirect_uri: NATIVE_CALLBACK,
			state: "s3",
		}).toString();
		expect(
			validateConsentRedirectUrl(
				"com.example.app:/oauth/callback?app=1&code=nat1&state=s3",
				nativeQuery,
				LOCAL_ORIGIN,
				{ expectedAction: "approve" },
			),
		).not.toBeNull();

		expect(validateConsentRedirectUrl("/error?error=access_denied", httpsQuery, LOCAL_ORIGIN)).toBe(
			"/error?error=access_denied",
		);
		expect(
			validateConsentRedirectUrl(
				"/api/auth/error?error=invalid_request",
				httpsQuery,
				LOCAL_ORIGIN,
			),
		).toBe("/api/auth/error?error=invalid_request");
	});

	it("rejects state/iss/action violations, duplicates, unapproved internal paths, and unsafe URLs", () => {
		const httpsQuery = new URLSearchParams({
			redirect_uri: HTTPS_CALLBACK,
			state: "s1",
		}).toString();
		const noStateQuery = new URLSearchParams({ redirect_uri: HTTPS_CALLBACK }).toString();
		const dupRequestState = new URLSearchParams([
			["redirect_uri", HTTPS_CALLBACK],
			["state", "s1"],
			["state", "s2"],
		]).toString();
		const localQuery = new URLSearchParams({
			redirect_uri: LOCALHOST_CALLBACK,
			state: "s2",
		}).toString();
		const nativeQuery = new URLSearchParams({
			redirect_uri: NATIVE_CALLBACK,
			state: "s3",
		}).toString();

		const badCases: Array<[string, string, { expectedAction?: "approve" | "deny" }?]> = [
			["javascript:alert(1)", httpsQuery],
			["data:text/html,<script>alert(1)</script>", httpsQuery],
			["vbscript:msgbox(1)", httpsQuery],
			["file:///etc/passwd", httpsQuery],
			["blob:https://client.example.com/123", httpsQuery],
			["evilapp://oauth/callback?tenant=demo&code=1&state=s1", httpsQuery],
			["//evil.example.com/oauth/callback", httpsQuery],
			["https://evil.example.com/oauth/callback?tenant=demo&code=1&state=s1", httpsQuery],
			["https://client.example.com:8443/oauth/callback?tenant=demo&code=1&state=s1", httpsQuery],
			["https://client.example.com/oauth/callback-evil?tenant=demo&code=1&state=s1", httpsQuery],
			["https://client.example.com/oauth/callback?code=1&state=s1", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=other&code=1&state=s1", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=demo&code=1&state=s1&extra=bad", httpsQuery],
			["https://user:pass@client.example.com/oauth/callback?tenant=demo&code=1&state=s1", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=demo&code=1&state=s1#frag", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=demo\r\nSet-Cookie:a=b", httpsQuery],
			["not-a-url", httpsQuery],
			["http://localhost:3001/cb?mode=dev&code=1&state=s2", localQuery],
			["http://127.0.0.1:3000/cb?mode=dev&code=1&state=s2", localQuery],
			["com.other.app:/oauth/callback?app=1&code=1&state=s3", nativeQuery],
			["com.example.app:/other?app=1&code=1&state=s3", nativeQuery],
			["com.example.app:/oauth/callback?code=1&state=s3", nativeQuery],
			// L1: disallowed internal paths
			["/select-organization", httpsQuery],
			["/api/auth/sign-out", httpsQuery],
			["/api/auth/oauth2/authorize?client_id=x", httpsQuery],
			// M2: state symmetry, duplicates, issuer, approve/deny separation
			["https://client.example.com/oauth/callback?tenant=demo&code=1&state=unexpected", noStateQuery],
			["https://client.example.com/oauth/callback?tenant=demo&code=1", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=demo&code=1&state=wrong", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=demo&code=1&state=s1&state=s1", httpsQuery],
			["https://client.example.com/oauth/callback?tenant=demo&code=1&state=s1", dupRequestState],
			["https://client.example.com/oauth/callback?tenant=demo&code=1&code=2&state=s1", httpsQuery],
			[
				"https://client.example.com/oauth/callback?tenant=demo&code=1&state=s1&iss=https%3A%2F%2Fevil.example.com",
				httpsQuery,
			],
			[
				`https://client.example.com/oauth/callback?tenant=demo&code=1&state=s1&iss=${encodeURIComponent(EXPECTED_ISSUER)}&iss=${encodeURIComponent(EXPECTED_ISSUER)}`,
				httpsQuery,
			],
			[
				"https://client.example.com/oauth/callback?tenant=demo&code=1&error=access_denied&state=s1",
				httpsQuery,
				{ expectedAction: "approve" },
			],
			[
				"https://client.example.com/oauth/callback?tenant=demo&state=s1",
				httpsQuery,
				{ expectedAction: "approve" },
			],
			[
				"https://client.example.com/oauth/callback?tenant=demo&code=1&error=access_denied&state=s1",
				httpsQuery,
				{ expectedAction: "deny" },
			],
			[
				"https://client.example.com/oauth/callback?tenant=demo&error=server_error&state=s1",
				httpsQuery,
				{ expectedAction: "deny" },
			],
		];

		for (const [candidate, query, opts] of badCases) {
			expect(
				validateConsentRedirectUrl(candidate, query, LOCAL_ORIGIN, opts),
				candidate,
			).toBeNull();
		}
	});
});

describe("secure OAuth consent flow (M1, M3, L2, L3, L4)", () => {
	it("rejects invalid, past, zero, negative, and non-finite oauthQueryExp in createConsentContext (L3)", async () => {
		const now = Math.floor(Date.now() / 1000);
		for (const badExp of [now - 1, now, 0, -100, Number.NaN, Number.POSITIVE_INFINITY, now + 10.5]) {
			await expect(
				createConsentContext(
					{
						userId: "u1",
						sessionId: "s1",
						organizationId: "o1",
						oauthQuery: "client_id=c1",
						oauthQueryExp: badExp,
					},
					TEST_AUTH_SECRET,
				),
			).rejects.toThrow("expired or has an invalid expiry");
		}
	});

	it("rejects missing, invalid, wrong-secret, duplicate-sig, and expired oauth_query and sets no-referrer (L2)", async () => {
		const alice = await createUser("Query Alice", "consent-query@example.com", "strong-pass-1111");
		await registerClient({
			clientId: "consent-query-client",
			name: "Query Client",
			redirectUris: [HTTPS_CALLBACK],
		});

		const validQuery = await getSignedOAuthQuery({
			cookie: alice.cookie,
			clientId: "consent-query-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-q",
		});

		const missingGet = await callWorker("/consent", { headers: { Cookie: alice.cookie } });
		expect(missingGet.status).toBe(400);
		expect(missingGet.headers.get("referrer-policy")).toBe("no-referrer");

		const tamperedGet = await callWorker(`/consent?${validQuery}&scope=admin`, {
			headers: { Cookie: alice.cookie },
		});
		expect(tamperedGet.status).toBe(400);

		const duplicateSigGet = await callWorker(`/consent?${validQuery}&sig=extra`, {
			headers: { Cookie: alice.cookie },
		});
		expect(duplicateSigGet.status).toBe(400);

		const expiredParams = new URLSearchParams({
			client_id: "consent-query-client",
			redirect_uri: HTTPS_CALLBACK,
			exp: String(Math.floor(Date.now() / 1000) - 60),
		});
		const expiredQuery = await signTamperedQuery(expiredParams, TEST_AUTH_SECRET);
		const expiredGet = await callWorker(`/consent?${expiredQuery}`, {
			headers: { Cookie: alice.cookie },
		});
		expect(expiredGet.status).toBe(400);

		const wrongSecretParams = new URLSearchParams({
			client_id: "consent-query-client",
			redirect_uri: HTTPS_CALLBACK,
			exp: String(Math.floor(Date.now() / 1000) + 600),
		});
		const wrongSecretQuery = await signTamperedQuery(wrongSecretParams, "wrong-secret");
		const wrongSecretGet = await callWorker(`/consent?${wrongSecretQuery}`, {
			headers: { Cookie: alice.cookie },
		});
		expect(wrongSecretGet.status).toBe(400);

		const badPost = await postConsent(alice.cookie, {
			accept: true,
			oauth_query: `${validQuery}&scope=evil`,
			consent_context: "dummy.sig",
		});
		expect(badPost.status).toBe(400);
	});

	it("enforces Origin, Content-Type, body size, unknown/disabled client, session, and active org gates (M3, L2)", async () => {
		const user = await createUser("Gate User", "consent-gate@example.com", "strong-pass-2222");
		await registerClient({
			clientId: "consent-gate-client",
			name: "Gate Client",
			redirectUris: [HTTPS_CALLBACK],
		});
		await registerClient({
			clientId: "consent-disabled-client",
			name: "Disabled Client",
			redirectUris: [HTTPS_CALLBACK],
			disabled: 1,
		});

		const validQuery = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-gate-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-g",
		});

		const unauthGet = await callWorker(`/consent?${validQuery}`);
		expect(unauthGet.status).toBe(302);
		expect(unauthGet.headers.get("location")).toBe("/login");
		expect(unauthGet.headers.get("referrer-policy")).toBe("no-referrer");

		const unauthPost = await callWorker("/consent", {
			method: "POST",
			headers: { Origin: LOCAL_ORIGIN, "Content-Type": "application/json" },
			body: JSON.stringify({ accept: true, oauth_query: validQuery, consent_context: "a.b" }),
		});
		expect(unauthPost.status).toBe(401);

		const missingOrigin = await callWorker("/consent", {
			method: "POST",
			headers: { Cookie: user.cookie, "Content-Type": "application/json" },
			body: JSON.stringify({ accept: true, oauth_query: validQuery, consent_context: "a.b" }),
		});
		expect(missingOrigin.status).toBe(403);

		const crossOrigin = await callWorker("/consent", {
			method: "POST",
			headers: {
				Cookie: user.cookie,
				Origin: "https://evil.example.com",
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ accept: true, oauth_query: validQuery, consent_context: "a.b" }),
		});
		expect(crossOrigin.status).toBe(403);

		const wrongContentType = await callWorker("/consent", {
			method: "POST",
			headers: { Cookie: user.cookie, Origin: LOCAL_ORIGIN, "Content-Type": "text/plain" },
			body: "{}",
		});
		expect(wrongContentType.status).toBe(415);

		const oversized = await callWorker("/consent", {
			method: "POST",
			headers: { Cookie: user.cookie, Origin: LOCAL_ORIGIN, "Content-Type": "application/json" },
			body: JSON.stringify({ accept: true, oauth_query: "x".repeat(9000), consent_context: "a.b" }),
		});
		expect(oversized.status).toBe(413);

		const deleteRes = await callWorker("/consent", { method: "DELETE" });
		expect(deleteRes.status).toBe(405);
		expect(deleteRes.headers.get("allow")).toBe("GET, POST");

		// Unknown and disabled clients fail safely with 400.
		const unknownParams = new URLSearchParams({
			client_id: "does-not-exist",
			redirect_uri: HTTPS_CALLBACK,
			exp: String(Math.floor(Date.now() / 1000) + 600),
		});
		const unknownQuery = await signTamperedQuery(unknownParams, TEST_AUTH_SECRET);
		expect((await callWorker(`/consent?${unknownQuery}`, { headers: { Cookie: user.cookie } })).status).toBe(
			400,
		);

		const disabledParams = new URLSearchParams({
			client_id: "consent-disabled-client",
			redirect_uri: HTTPS_CALLBACK,
			exp: String(Math.floor(Date.now() / 1000) + 600),
		});
		const disabledQuery = await signTamperedQuery(disabledParams, TEST_AUTH_SECRET);
		expect((await callWorker(`/consent?${disabledQuery}`, { headers: { Cookie: user.cookie } })).status).toBe(
			400,
		);

		// Missing activeOrganizationId redirects to /select-organization with no-referrer.
		await env.AUTH_DB.prepare('UPDATE "session" SET "activeOrganizationId" = NULL WHERE "id" = ?')
			.bind(user.sessionId)
			.run();
		const noOrgGet = await callWorker(`/consent?${validQuery}`, {
			headers: { Cookie: user.cookie },
		});
		expect(noOrgGet.status).toBe(302);
		expect(noOrgGet.headers.get("location")).toBe("/select-organization");
		expect(noOrgGet.headers.get("referrer-policy")).toBe("no-referrer");
	});

	it("enforces single-use consent_context against sequential, deny-then-approve, and concurrent replay (M1)", async () => {
		const user = await createUser("Replay User", "consent-replay@example.com", "strong-pass-5555");
		await registerClient({
			clientId: "consent-replay-client",
			name: "Replay Client",
			redirectUris: [HTTPS_CALLBACK],
		});
		const query = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-replay-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-rep",
		});

		// Deny consumes jti; reusing the same consent_context for Approve must fail with 409 CONSENT_USED.
		const denyPage = await openConsent(user.cookie, query);
		const denyRes = await postConsent(user.cookie, {
			accept: false,
			oauth_query: denyPage.oauthQuery,
			consent_context: denyPage.consentContext,
		});
		expect(denyRes.status).toBe(200);

		const reuseAfterDeny = await postConsent(user.cookie, {
			accept: true,
			oauth_query: denyPage.oauthQuery,
			consent_context: denyPage.consentContext,
		});
		expect(reuseAfterDeny.status).toBe(409);
		expect((await reuseAfterDeny.json<{ code?: string }>()).code).toBe("CONSENT_USED");

		// Fresh consent page allows Approve; sequential replay fails with 409 CONSENT_USED.
		const approvePage = await openConsent(user.cookie, query);
		const approveRes = await postConsent(user.cookie, {
			accept: true,
			oauth_query: approvePage.oauthQuery,
			consent_context: approvePage.consentContext,
		});
		expect(approveRes.status).toBe(200);

		const sequentialReplay = await postConsent(user.cookie, {
			accept: true,
			oauth_query: approvePage.oauthQuery,
			consent_context: approvePage.consentContext,
		});
		expect(sequentialReplay.status).toBe(409);
		expect((await sequentialReplay.json<{ code?: string }>()).code).toBe("CONSENT_USED");

		// Concurrent replay: exactly one succeeds (200) and one is rejected (409 CONSENT_USED).
		const racePage = await openConsent(user.cookie, query);
		const [raceA, raceB] = await Promise.all([
			postConsent(user.cookie, {
				accept: true,
				oauth_query: racePage.oauthQuery,
				consent_context: racePage.consentContext,
			}),
			postConsent(user.cookie, {
				accept: true,
				oauth_query: racePage.oauthQuery,
				consent_context: racePage.consentContext,
			}),
		]);
		const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
		expect(statuses).toEqual([200, 409]);

		const consentRows = await env.AUTH_DB.prepare(
			'SELECT count(*) AS count FROM "oauthConsent" WHERE "userId" = ?',
		)
			.bind(user.userId)
			.first<{ count: number }>();
		expect(consentRows?.count).toBe(1);
	});

	it("keeps jti consumed if oauth2Consent fails afterward (fail-closed, M1)", async () => {
		const user = await createUser("Fail User", "consent-fail@example.com", "strong-pass-6666");
		await registerClient({
			clientId: "consent-fail-client",
			name: "Fail Client",
			redirectUris: [HTTPS_CALLBACK],
		});
		const query = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-fail-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-fail",
		});

		const page = await openConsent(user.cookie, query);

		// Delete client after GET so oauth2Consent fails hard after jti consumption.
		await env.AUTH_DB.prepare('DELETE FROM "oauthClient" WHERE "clientId" = ?')
			.bind("consent-fail-client")
			.run();

		const failedPost = await postConsent(user.cookie, {
			accept: true,
			oauth_query: page.oauthQuery,
			consent_context: page.consentContext,
		});
		if (failedPost.status === 200) {
			const failedUrl = (await failedPost.json<{ url: string }>()).url;
			expect(failedUrl).toContain("/api/auth/error");
			expect(failedUrl).not.toContain("code=");
		} else {
			expect(failedPost.status).toBeGreaterThanOrEqual(400);
		}

		// Even after re-registering the client, the consumed jti must NOT be reusable.
		await registerClient({
			clientId: "consent-fail-client",
			name: "Fail Client",
			redirectUris: [HTTPS_CALLBACK],
		});

		const retrySame = await postConsent(user.cookie, {
			accept: true,
			oauth_query: page.oauthQuery,
			consent_context: page.consentContext,
		});
		expect(retrySame.status).toBe(409);
		expect((await retrySame.json<{ code?: string }>()).code).toBe("CONSENT_USED");
	});

	it("rejects tampered, wrong-user, wrong-session, mismatched-query consent_context, and revoked membership (M3)", async () => {
		const alice = await createUser("Alice Ctx", "consent-alice-ctx@example.com", "strong-pass-7777");
		const bob = await createUser("Bob Ctx", "consent-bob-ctx@example.com", "strong-pass-8888");
		const aliceSession2Cookie = await loginUser("consent-alice-ctx@example.com", "strong-pass-7777");

		await registerClient({
			clientId: "consent-ctx-client",
			name: "Ctx Client",
			redirectUris: [HTTPS_CALLBACK],
		});

		const query1 = await getSignedOAuthQuery({
			cookie: alice.cookie,
			clientId: "consent-ctx-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-c1",
		});
		const query2 = await getSignedOAuthQuery({
			cookie: alice.cookie,
			clientId: "consent-ctx-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-c2",
		});

		const page = await openConsent(alice.cookie, query1);

		// Wrong user
		expect(
			(
				await postConsent(bob.cookie, {
					accept: true,
					oauth_query: page.oauthQuery,
					consent_context: page.consentContext,
				})
			).status,
		).toBe(400);

		// Same user, different session
		expect(
			(
				await postConsent(aliceSession2Cookie, {
					accept: true,
					oauth_query: page.oauthQuery,
					consent_context: page.consentContext,
				})
			).status,
		).toBe(400);

		// Paired with different valid oauth_query
		expect(
			(
				await postConsent(alice.cookie, {
					accept: true,
					oauth_query: query2,
					consent_context: page.consentContext,
				})
			).status,
		).toBe(400);

		// Tampered consent_context signature
		expect(
			(
				await postConsent(alice.cookie, {
					accept: true,
					oauth_query: page.oauthQuery,
					consent_context: `${page.consentContext}tamper`,
				})
			).status,
		).toBe(400);

		// Revoke Alice's membership between GET and POST -> 403.
		await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?')
			.bind(alice.userId)
			.run();
		expect(
			(
				await postConsent(alice.cookie, {
					accept: true,
					oauth_query: page.oauthQuery,
					consent_context: page.consentContext,
				})
			).status,
		).toBe(403);
	});

	it("supports approve/deny end-to-end for HTTPS, localhost, and native-app callbacks with XSS/referrer/client-guard checks (M3, L2, L4)", async () => {
		const user = await createUser("Approve User", "consent-approve@example.com", "strong-pass-3333");
		await registerClient({
			clientId: "consent-approve-client",
			name: "<script>alert(1)</script> App",
			uri: "javascript:alert(2)",
			redirectUris: [HTTPS_CALLBACK],
		});
		await registerClient({
			clientId: "consent-native-client",
			name: "Native Client",
			applicationType: "native",
			redirectUris: [LOCALHOST_CALLBACK],
		});
		await registerClient({
			clientId: "consent-native-deny-client",
			name: "Native Deny Client",
			applicationType: "native",
			redirectUris: [NATIVE_CALLBACK],
		});

		const httpsQuery = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-approve-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-ok",
		});
		const page = await openConsent(user.cookie, httpsQuery);
		expect(page.pageRes.headers.get("cache-control")).toBe("no-store");
		expect(page.pageRes.headers.get("referrer-policy")).toBe("no-referrer");
		expect(page.pageRes.headers.get("x-frame-options")).toBe("DENY");
		expect(page.pageRes.headers.get("content-security-policy")).toContain("script-src 'nonce-");
		expect(page.pageRes.headers.get("content-security-policy")).not.toContain("unsafe-inline");
		expect(page.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; App");
		expect(page.html).not.toContain("<script>alert(1)</script>");
		expect(page.html).not.toContain("javascript:alert(2)");
		// L4: client-side redirect guard rejects //, backslashes, and control characters.
		expect(page.html).toContain('url.startsWith("//")');
		expect(page.html).toContain(String.raw`url.includes("\\")`);
		expect(page.html).toContain("code <= 0x1f || code === 0x7f");

		// Reject extra untrusted field.
		const extraFieldPost = await callWorker("/consent", {
			method: "POST",
			headers: {
				Cookie: user.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				accept: true,
				oauth_query: page.oauthQuery,
				consent_context: page.consentContext,
				redirect_uri: "https://evil.example.com/steal",
			}),
		});
		expect(extraFieldPost.status).toBe(400);

		const approveRes = await postConsent(user.cookie, {
			accept: true,
			oauth_query: page.oauthQuery,
			consent_context: page.consentContext,
		});
		expect(approveRes.status).toBe(200);
		const approveUrl = new URL((await approveRes.json<{ url: string }>()).url);
		expect(approveUrl.origin + approveUrl.pathname).toBe(
			"https://client.example.com/oauth/callback",
		);
		expect(approveUrl.searchParams.get("tenant")).toBe("demo");
		expect(approveUrl.searchParams.get("state")).toBe("state-ok");
		expect(approveUrl.searchParams.get("code")).toBeTruthy();
		expect(approveUrl.searchParams.get("iss")).toBe(EXPECTED_ISSUER);

		// End-to-end localhost approve
		const localQuery = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-native-client",
			redirectUri: LOCALHOST_CALLBACK,
			state: "state-local",
		});
		const localPage = await openConsent(user.cookie, localQuery);
		const localRes = await postConsent(user.cookie, {
			accept: true,
			oauth_query: localPage.oauthQuery,
			consent_context: localPage.consentContext,
		});
		expect(localRes.status).toBe(200);
		const localUrl = new URL((await localRes.json<{ url: string }>()).url);
		expect(localUrl.origin + localUrl.pathname).toBe("http://localhost:3000/cb");
		expect(localUrl.searchParams.get("mode")).toBe("dev");
		expect(localUrl.searchParams.get("state")).toBe("state-local");
		expect(localUrl.searchParams.get("code")).toBeTruthy();

		// End-to-end native-app deny
		const nativeQuery = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-native-deny-client",
			redirectUri: NATIVE_CALLBACK,
			state: "state-native",
		});
		const nativePage = await openConsent(user.cookie, nativeQuery);
		const nativeDenyRes = await postConsent(user.cookie, {
			accept: false,
			oauth_query: nativePage.oauthQuery,
			consent_context: nativePage.consentContext,
		});
		expect(nativeDenyRes.status).toBe(200);
		const nativeUrl = new URL((await nativeDenyRes.json<{ url: string }>()).url);
		expect(nativeUrl.protocol).toBe("com.example.app:");
		expect(nativeUrl.pathname).toBe("/oauth/callback");
		expect(nativeUrl.searchParams.get("app")).toBe("1");
		expect(nativeUrl.searchParams.get("error")).toBe("access_denied");
		expect(nativeUrl.searchParams.get("state")).toBe("state-native");
	});

	it("blocks approving stale consent after switching active organization (Org A -> Org B) with ORG_CHANGED", async () => {
		const user = await createUser("Switch User", "consent-switch@example.com", "strong-pass-4444");
		const orgA = personalOrganizationIdForUser(user.userId);
		const orgB = "org-b-switch-test";
		const now = new Date().toISOString();

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare(
				'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
			).bind(orgB, "Organization B", "org-b-switch", now),
			env.AUTH_DB.prepare(
				'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
			).bind("member-switch-org-b", orgB, user.userId, "member", now),
		]);

		await registerClient({
			clientId: "consent-switch-client",
			name: "Switch Client",
			redirectUris: [HTTPS_CALLBACK],
		});

		const validQuery = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId: "consent-switch-client",
			redirectUri: HTTPS_CALLBACK,
			state: "state-sw",
		});

		const page = await openConsent(user.cookie, validQuery);
		expect(page.html).toContain("Switch User&#39;s Organization");

		const switchRes = await callWorker("/select-organization", {
			method: "POST",
			headers: {
				Cookie: user.cookie,
				Origin: LOCAL_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ organizationId: orgB }),
		});
		expect(switchRes.status).toBe(200);

		const staleApprove = await postConsent(user.cookie, {
			accept: true,
			oauth_query: page.oauthQuery,
			consent_context: page.consentContext,
		});
		expect(staleApprove.status).toBe(409);
		expect((await staleApprove.json<{ code?: string }>()).code).toBe("ORG_CHANGED");

		const consentCount = await env.AUTH_DB.prepare(
			'SELECT count(*) AS count FROM "oauthConsent" WHERE "userId" = ?',
		)
			.bind(user.userId)
			.first<{ count: number }>();
		expect(consentCount?.count).toBe(0);

		// Confirm valid active org constant still unused.
		expect(orgA).toContain("personal_");
	});

	it("fails closed on invalid organization roles (owner, empty, superadmin) on GET and POST /consent without burning jti", async () => {
		const user = await createUser(
			"Consent Role User",
			"consent-role@example.com",
			"strong-pass-12345",
		);
		const personalOrgId = personalOrganizationIdForUser(user.userId);
		const clientId = "consent-role-client";
		await registerClient({
			clientId,
			name: "Role Client",
			redirectUris: [HTTPS_CALLBACK],
		});

		const validQuery = await getSignedOAuthQuery({
			cookie: user.cookie,
			clientId,
			redirectUri: HTTPS_CALLBACK,
			state: "state-role-check",
		});

		// Render a valid consent_context while role is still "admin"
		const validPage = await openConsent(user.cookie, validQuery);
		expect(validPage.consentContext.length).toBeGreaterThan(0);

		for (const invalidRole of ["owner", "", "superadmin"]) {
			await env.AUTH_DB.prepare(
				'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
			)
				.bind(invalidRole, personalOrgId, user.userId)
				.run();

			// GET /consent redirects to /select-organization without rendering consent or minting a context
			const getRes = await callWorker(`/consent?${validQuery}`, {
				headers: { Cookie: user.cookie },
				redirect: "manual",
			});
			expect(getRes.status, `GET role=${invalidRole}`).toBe(302);
			expect(getRes.headers.get("location"), `GET role=${invalidRole}`).toBe(
				"/select-organization",
			);
			expect(getRes.headers.get("referrer-policy"), `GET role=${invalidRole}`).toBe("no-referrer");

			// POST /consent rejects with 403 before consuming jti
			const postRes = await postConsent(user.cookie, {
				accept: true,
				oauth_query: validPage.oauthQuery,
				consent_context: validPage.consentContext,
			});
			expect(postRes.status, `POST role=${invalidRole}`).toBe(403);
		}

		// Restoring a valid role ("member") allows GET and POST /consent to succeed using the unburned jti
		await env.AUTH_DB.prepare(
			'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind("member", personalOrgId, user.userId)
			.run();
		const memberGetRes = await callWorker(`/consent?${validQuery}`, {
			headers: { Cookie: user.cookie },
			redirect: "manual",
		});
		expect(memberGetRes.status).toBe(200);

		const memberPostRes = await postConsent(user.cookie, {
			accept: true,
			oauth_query: validPage.oauthQuery,
			consent_context: validPage.consentContext,
		});
		expect(memberPostRes.status).toBe(200);
		const memberJson = await memberPostRes.json<{ redirect: true; url: string }>();
		expect(memberJson.redirect).toBe(true);
		expect(new URL(memberJson.url).searchParams.get("code")).toBeTruthy();
	});
});
