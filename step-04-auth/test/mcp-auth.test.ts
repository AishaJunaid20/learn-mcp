import { env, exports } from "cloudflare:workers";
import { symmetricDecrypt } from "better-auth/crypto";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import type { AuthEnv } from "../src/auth.ts";
import { personalOrganizationIdForUser } from "../src/auth.ts";
import worker from "../src/index.ts";

const LOCAL_ORIGIN = "http://localhost:5173";
const EXPECTED_ISSUER = `${LOCAL_ORIGIN}/api/auth`;
const EXPECTED_RESOURCE = `${LOCAL_ORIGIN}/mcp`;
const CALLBACK_URI = "https://client.example.com/oauth/callback";
const CIMD_WORKER_ORIGIN = "https://alternate-worker.example.workers.dev";
const MCP_INSPECTOR_CLIENT_ID =
	`${CIMD_WORKER_ORIGIN}/oauth/mcp-inspector-client.json`;
const MCP_INSPECTOR_CALLBACK_URI = "http://127.0.0.1:6274/oauth/callback";
const TEST_AUTH_SECRET = "test-only-auth-secret-not-for-production-use-012345";
const PROTOCOL_VERSION = "2026-07-28";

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

function makeTestEnv(origin = LOCAL_ORIGIN): AuthEnv {
	return {
		AUTH_DB: env.AUTH_DB,
		BETTER_AUTH_URL: origin,
		BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
	};
}

async function callWorker(
	path: string,
	init: RequestInit = {},
	origin = LOCAL_ORIGIN,
): Promise<Response> {
	return worker.fetch(new Request(`${origin}${path}`, init), makeTestEnv(origin), noopCtx);
}

function extractCookiePair(response: Response): string {
	const setCookie = response.headers.get("set-cookie");
	if (!setCookie) {
		throw new Error("Expected Set-Cookie header in auth response");
	}
	return setCookie.split(";")[0] ?? "";
}

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const jwtClaimsSchema = z.object({
	sub: z.string().optional(),
	orgId: z.string().optional(),
	azp: z.string().optional(),
	iss: z.string().optional(),
	aud: z.union([z.string(), z.array(z.string())]).optional(),
	exp: z.number().optional(),
	iat: z.number().optional(),
});

const jwkSchema = z.object({
	kty: z.string(),
	crv: z.string().optional(),
	x: z.string().optional(),
	y: z.string().optional(),
	d: z.string().optional(),
	n: z.string().optional(),
	e: z.string().optional(),
	p: z.string().optional(),
	q: z.string().optional(),
	dp: z.string().optional(),
	dq: z.string().optional(),
	qi: z.string().optional(),
});

const discoveryMetadataSchema = z.object({
	resource: z.string().optional(),
	authorization_servers: z.array(z.string()).optional(),
	issuer: z.string().optional(),
	authorization_endpoint: z.string().optional(),
	token_endpoint: z.string().optional(),
	jwks_uri: z.string().optional(),
});

const adminMembersStructuredSchema = z.object({
	members: z.array(
		z.object({
			userId: z.string(),
			email: z.string(),
			role: z.string(),
		}),
	),
	total: z.number().int(),
});

const createdNoteStructuredSchema = z.object({
	note: z.object({
		id: z.string(),
	}),
});

const jsonRpcErrorSchema = z.object({
	code: z.number(),
	message: z.string(),
});

function parseJsonRpcMessage<T>(
	raw: string,
	resultSchema: z.ZodType<T>,
): { result?: T; error?: { code: number; message: string } } {
	const envelope = z
		.object({
			result: z.unknown().optional(),
			error: jsonRpcErrorSchema.optional(),
		})
		.parse(JSON.parse(raw));
	if (envelope.result !== undefined) {
		return { result: resultSchema.parse(envelope.result), error: envelope.error };
	}
	return { error: envelope.error };
}

function decodeBase64UrlJwtPayload(segment: string): TestJwtPayload {
	const padded = segment.replaceAll("-", "+").replaceAll("_", "/");
	const padLength = (4 - (padded.length % 4)) % 4;
	const binary = atob(padded + "=".repeat(padLength));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return jwtClaimsSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

function parseJwtClaims(token: string): TestJwtPayload {
	const parts = token.split(".");
	if (parts.length !== 3 || !parts[1]) {
		throw new Error("Expected a 3-part JWT");
	}
	return decodeBase64UrlJwtPayload(parts[1]);
}

type TestJwtPayload = z.infer<typeof jwtClaimsSchema>;

async function signJwtWithStoredKey(payload: TestJwtPayload): Promise<string> {
	const row = await env.AUTH_DB.prepare(
		'SELECT "id", "privateKey", "alg" FROM "jwks" ORDER BY "createdAt" DESC LIMIT 1',
	).first<{ id: string; privateKey: string; alg: string | null }>();
	if (!row) {
		throw new Error("Expected at least one signing key in jwks table");
	}

	let privateJwkJson = row.privateKey;
	const parsedKey: unknown = JSON.parse(row.privateKey);
	if (typeof parsedKey === "string") {
		privateJwkJson = await symmetricDecrypt({
			key: TEST_AUTH_SECRET,
			data: parsedKey,
		});
	}
	const jwk: JsonWebKey = jwkSchema.parse(JSON.parse(privateJwkJson));
	const alg = row.alg ?? (jwk.kty === "OKP" ? "EdDSA" : "RS256");

	let signingKey: CryptoKey;
	let signAlgorithm: Parameters<typeof crypto.subtle.sign>[0];
	if (alg === "EdDSA") {
		signingKey = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);
		signAlgorithm = { name: "Ed25519" };
	} else if (alg === "ES256") {
		signingKey = await crypto.subtle.importKey(
			"jwk",
			jwk,
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["sign"],
		);
		signAlgorithm = { name: "ECDSA", hash: "SHA-256" };
	} else {
		signingKey = await crypto.subtle.importKey(
			"jwk",
			jwk,
			{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
			false,
			["sign"],
		);
		signAlgorithm = { name: "RSASSA-PKCS1-v1_5" };
	}

	const encoder = new TextEncoder();
	const headerB64 = bytesToBase64Url(
		encoder.encode(JSON.stringify({ alg, typ: "JWT", kid: row.id })),
	);
	const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
	const signingInput = `${headerB64}.${payloadB64}`;
	const sigBuffer = await crypto.subtle.sign(signAlgorithm, signingKey, encoder.encode(signingInput));
	return `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuffer))}`;
}

async function createUser(
	name: string,
	email: string,
	password: string,
	origin = LOCAL_ORIGIN,
) {
	const res = await callWorker("/api/auth/sign-up/email", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: origin,
		},
		body: JSON.stringify({ name, email, password }),
	}, origin);
	expect(res.status).toBe(200);
	const cookie = extractCookiePair(res);
	const payload = await res.json<{ user: { id: string } }>();
	return {
		userId: payload.user.id,
		personalOrgId: personalOrganizationIdForUser(payload.user.id),
		cookie,
	};
}

async function registerOAuthClient(clientId: string) {
	const now = new Date().toISOString();
	await env.AUTH_DB.batch([
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO "oauthResource" (
				"id", "identifier", "name", "createdAt", "updatedAt"
			) VALUES (?, ?, ?, ?, ?)`,
		).bind("res_local_mcp", EXPECTED_RESOURCE, "MCP Server", now, now),
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO "oauthClient" (
				"id", "clientId", "disabled", "skipConsent", "redirectUris",
				"tokenEndpointAuthMethod", "applicationType", "grantTypes",
				"responseTypes", "requirePKCE", "name", "createdAt", "updatedAt"
			) VALUES (?, ?, 0, 0, ?, 'none', 'web', '["authorization_code","refresh_token"]', '["code"]', 1, ?, ?, ?)`,
		).bind(
			`rec_${clientId}`,
			clientId,
			JSON.stringify([CALLBACK_URI]),
			`Test Client ${clientId}`,
			now,
			now,
		),
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO "oauthClientResource" (
				"id", "clientId", "resourceId", "createdAt"
			) VALUES (?, ?, ?, ?)`,
		).bind(`cr_${clientId}`, clientId, EXPECTED_RESOURCE, now),
	]);
}

function extractHiddenValue(html: string, id: string): string {
	const match = html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`));
	if (!match?.[1]) {
		throw new Error(`Missing hidden field ${id} in consent HTML`);
	}
	return match[1]
		.replaceAll("&amp;", "&")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'");
}

async function issueOAuthTokens(input: {
	clientId: string;
	cookie: string;
	scope?: string;
}): Promise<{ accessToken: string; refreshToken?: string; scope?: string }> {
	const verifierBytes = new Uint8Array(32);
	crypto.getRandomValues(verifierBytes);
	const codeVerifier = bytesToBase64Url(verifierBytes);
	const challengeDigest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(codeVerifier),
	);
	const codeChallenge = bytesToBase64Url(new Uint8Array(challengeDigest));
	const state = `state_${crypto.randomUUID()}`;

	const authorizeParams = new URLSearchParams({
		response_type: "code",
		client_id: input.clientId,
		redirect_uri: CALLBACK_URI,
		scope: input.scope ?? "openid profile email offline_access",
		resource: EXPECTED_RESOURCE,
		state,
		code_challenge: codeChallenge,
		code_challenge_method: "S256",
		prompt: "consent",
	});

	const authorizeRes = await callWorker(`/api/auth/oauth2/authorize?${authorizeParams.toString()}`, {
		headers: { Cookie: input.cookie },
		redirect: "manual",
	});
	expect(authorizeRes.status).toBe(302);
	const consentLocation = authorizeRes.headers.get("location");
	if (!consentLocation) {
		throw new Error("Expected authorize redirect location");
	}
	const consentUrl = new URL(consentLocation, LOCAL_ORIGIN);
	expect(consentUrl.pathname).toBe("/consent");

	const consentGet = await callWorker(`${consentUrl.pathname}${consentUrl.search}`, {
		headers: { Cookie: input.cookie },
	});
	expect(consentGet.status).toBe(200);
	const consentHtml = await consentGet.text();
	const oauthQuery = extractHiddenValue(consentHtml, "oauth-query");
	const consentContext = extractHiddenValue(consentHtml, "consent-context");

	const consentPost = await callWorker("/consent", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: LOCAL_ORIGIN,
			Cookie: input.cookie,
		},
		body: JSON.stringify({
			accept: true,
			oauth_query: oauthQuery,
			consent_context: consentContext,
		}),
	});
	expect(consentPost.status).toBe(200);
	const consentJson = await consentPost.json<{ redirect: true; url: string }>();
	const callbackUrl = new URL(consentJson.url);
	expect(callbackUrl.searchParams.get("state")).toBe(state);
	const code = callbackUrl.searchParams.get("code");
	if (!code) {
		throw new Error("Expected authorization code in consent redirect");
	}

	const tokenBody = new URLSearchParams({
		grant_type: "authorization_code",
		client_id: input.clientId,
		code,
		redirect_uri: CALLBACK_URI,
		code_verifier: codeVerifier,
		resource: EXPECTED_RESOURCE,
	});
	const tokenRes = await callWorker("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: tokenBody.toString(),
	});
	expect(tokenRes.status).toBe(200);
	const tokenJson = await tokenRes.json<{
		access_token: string;
		refresh_token?: string;
		scope?: string;
	}>();
	return {
		accessToken: tokenJson.access_token,
		refreshToken: tokenJson.refresh_token,
		scope: tokenJson.scope,
	};
}

async function issueCimdMcpInspectorTokens(cookie: string): Promise<{
	accessToken: string;
	refreshToken?: string;
}> {
	const verifierBytes = new Uint8Array(32);
	crypto.getRandomValues(verifierBytes);
	const codeVerifier = bytesToBase64Url(verifierBytes);
	const challengeDigest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(codeVerifier),
	);
	const codeChallenge = bytesToBase64Url(new Uint8Array(challengeDigest));
	const state = `state_cimd_${crypto.randomUUID()}`;
	const cimdResource = `${CIMD_WORKER_ORIGIN}/mcp`;

	const authorizeParams = new URLSearchParams({
		response_type: "code",
		client_id: MCP_INSPECTOR_CLIENT_ID,
		redirect_uri: MCP_INSPECTOR_CALLBACK_URI,
		scope: "openid profile email offline_access",
		resource: cimdResource,
		state,
		code_challenge: codeChallenge,
		code_challenge_method: "S256",
		prompt: "consent",
	});
	const authorizeRes = await callWorker(
		`/api/auth/oauth2/authorize?${authorizeParams.toString()}`,
		{ headers: { Cookie: cookie } },
		CIMD_WORKER_ORIGIN,
	);
	expect(authorizeRes.status).toBe(302);
	const consentLocation = authorizeRes.headers.get("location");
	if (!consentLocation) {
		throw new Error("Expected CIMD authorize redirect location");
	}
	const consentUrl = new URL(consentLocation, CIMD_WORKER_ORIGIN);
	expect(consentUrl.pathname).toBe("/consent");

	const consentGet = await callWorker(`${consentUrl.pathname}${consentUrl.search}`, {
		headers: { Cookie: cookie },
	}, CIMD_WORKER_ORIGIN);
	expect(consentGet.status).toBe(200);
	const consentHtml = await consentGet.text();
	const oauthQuery = extractHiddenValue(consentHtml, "oauth-query");
	const consentContext = extractHiddenValue(consentHtml, "consent-context");

	const consentPost = await callWorker("/consent", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: CIMD_WORKER_ORIGIN,
			Cookie: cookie,
		},
		body: JSON.stringify({
			accept: true,
			oauth_query: oauthQuery,
			consent_context: consentContext,
		}),
	}, CIMD_WORKER_ORIGIN);
	expect(consentPost.status).toBe(200);
	const consentJson = await consentPost.json<{ redirect: true; url: string }>();
	const callbackUrl = new URL(consentJson.url);
	expect(callbackUrl.origin).toBe("http://127.0.0.1:6274");
	expect(callbackUrl.pathname).toBe("/oauth/callback");
	expect(callbackUrl.searchParams.get("state")).toBe(state);
	const code = callbackUrl.searchParams.get("code");
	if (!code) {
		throw new Error("Expected CIMD authorization code");
	}

	const tokenRes = await callWorker("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			client_id: MCP_INSPECTOR_CLIENT_ID,
			code,
			redirect_uri: MCP_INSPECTOR_CALLBACK_URI,
			code_verifier: codeVerifier,
			resource: cimdResource,
		}).toString(),
	}, CIMD_WORKER_ORIGIN);
	expect(tokenRes.status).toBe(200);
	const tokenJson = await tokenRes.json<{
		access_token: string;
		refresh_token?: string;
	}>();
	return {
		accessToken: tokenJson.access_token,
		refreshToken: tokenJson.refresh_token,
	};
}

const toolResultSchema = z.object({
	content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
	structuredContent: z.unknown().optional(),
	isError: z.boolean().optional(),
});

type McpParams = {
	name?: string;
	uri?: string;
	arguments?: object;
};

type McpResponse<T = unknown> = {
	status: number;
	headers: Headers;
	json: { result?: T; error?: { code: number; message: string } };
};

async function callMcp<T = unknown>(
	method: string,
	params: McpParams,
	token?: string,
	resultSchema: z.ZodType<T> = z.custom<T>(),
	origin = LOCAL_ORIGIN,
): Promise<McpResponse<T>> {
	const headers: Record<string, string> = {
		Host: new URL(origin).host,
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}
	if (typeof params.name === "string") {
		headers["Mcp-Name"] = params.name;
	} else if (typeof params.uri === "string") {
		headers["Mcp-Name"] = params.uri;
	}

	const response = await callWorker("/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	}, origin);
	const bodyText = await response.text();
	const contentType = response.headers.get("content-type") ?? "";
	const rawMessage = contentType.includes("text/event-stream")
		? bodyText
				.split(/\r?\n/)
				.find((line) => line.startsWith("data: "))
				?.slice("data: ".length)
		: bodyText;

	return {
		status: response.status,
		headers: response.headers,
		json: rawMessage ? parseJsonRpcMessage(rawMessage, resultSchema) : {},
	};
}

async function postMcpWithAuthHeaders(authValues: Array<string>): Promise<Response> {
	const headers = new Headers({
		Host: new URL(LOCAL_ORIGIN).host,
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": "tools/list",
	});
	for (const value of authValues) {
		headers.append("Authorization", value);
	}
	return callWorker("/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
			params: {
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
}

async function addMemberToOrg(orgId: string, userId: string, role: string) {
	await env.AUTH_DB.prepare(
		'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
	)
		.bind(`mem_${crypto.randomUUID()}`, orgId, userId, role, new Date().toISOString())
		.run();
}

async function selectActiveOrg(cookie: string, organizationId: string) {
	const res = await callWorker("/select-organization", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: LOCAL_ORIGIN,
			Cookie: cookie,
		},
		body: JSON.stringify({ organizationId }),
	});
	expect(res.status).toBe(200);
	return extractCookiePair(res);
}

beforeAll(async () => {
	await env.AUTH_DB.batch(SCHEMA_STATEMENTS.map((sql) => env.AUTH_DB.prepare(sql)));
	await import("../src/auth.ts");
}, 20_000);

describe("Task 6: OAuth discovery, token binding, /mcp protection, KV scoping, and admin tool", () => {
	it("handles synthetic OPTIONS /mcp requests and reports CORS headers", async () => {
		const trustedOrigin = LOCAL_ORIGIN;
		const untrustedOrigin = "https://evil.example";

		const noOrigin = await callWorker("/mcp", {
			method: "OPTIONS",
			headers: {
				Host: new URL(LOCAL_ORIGIN).host,
			},
		});
		expect(noOrigin.status).toBe(200);
		expect(noOrigin.headers.get("access-control-allow-origin")).toBe("*");
		expect(noOrigin.headers.get("access-control-allow-methods")).toBe(
			"GET, POST, DELETE, OPTIONS",
		);
		expect(noOrigin.headers.get("access-control-allow-headers")).toBe(
			"Content-Type, Accept, Authorization, mcp-session-id, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
		);
		expect(noOrigin.headers.get("access-control-expose-headers")).toBe("mcp-session-id");
		expect(noOrigin.headers.get("access-control-max-age")).toBe("86400");

		const trusted = await callWorker("/mcp", {
			method: "OPTIONS",
			headers: {
				Host: new URL(LOCAL_ORIGIN).host,
				Origin: trustedOrigin,
				"Access-Control-Request-Headers": "authorization, content-type",
				"Access-Control-Request-Method": "POST",
			},
		});
		expect(trusted.status).toBe(200);
		expect(trusted.headers.get("access-control-allow-origin")).toBe("*");
		expect(trusted.headers.get("access-control-allow-methods")).toContain("POST");
		expect(trusted.headers.get("access-control-allow-headers")).toContain("Authorization");
		expect(trusted.headers.get("access-control-allow-headers")).toContain("Content-Type");

		const untrusted = await callWorker("/mcp", {
			method: "OPTIONS",
			headers: {
				Host: new URL(LOCAL_ORIGIN).host,
				Origin: untrustedOrigin,
				"Access-Control-Request-Headers": "authorization, content-type",
				"Access-Control-Request-Method": "POST",
			},
		});
		expect(untrusted.status).toBe(403);
		expect(await untrusted.text()).toContain("Invalid Origin");
		expect(untrusted.headers.get("access-control-allow-origin")).toBe("*");

		const requestedHeaders = await callWorker("/mcp", {
			method: "OPTIONS",
			headers: {
				Host: new URL(LOCAL_ORIGIN).host,
				Origin: trustedOrigin,
				"Access-Control-Request-Headers": "Authorization, Content-Type",
				"Access-Control-Request-Method": "POST",
			},
		});
		expect(requestedHeaders.status).toBe(200);
		expect(requestedHeaders.headers.get("access-control-allow-origin")).toBe("*");
		expect(requestedHeaders.headers.get("access-control-allow-headers")).toContain("Authorization");
		expect(requestedHeaders.headers.get("access-control-allow-headers")).toContain("Content-Type");
	});

	it("stops KV pagination after 20 pages and rejects colon-containing scope segments", async () => {
		const user = await createUser(
			"KV Pagination",
			"kv-pagination@example.com",
			"strong-pass-12345",
		);
		const clientId = "mcp-kv-pagination-client";
		await registerOAuthClient(clientId);
		const { accessToken } = await issueOAuthTokens({ clientId, cookie: user.cookie });

		const paginationIds: Array<string> = [];
		for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
			const id = crypto.randomUUID();
			paginationIds.push(id);
			await env.NOTES.put(
				`org:${user.personalOrgId}:user:${user.userId}:note:${id}`,
				JSON.stringify({
					id,
					title: `Page note ${pageIndex + 1}`,
					content: "Synthetic pagination note.",
					tag: "other",
					createdAt: "2026-12-31T00:00:00.000Z",
				}),
			);
		}

		let page = 0;
		const listSpy = vi.spyOn(env.NOTES, "list").mockImplementation(async () => {
			page += 1;
			return {
				keys: [
					{
						name: `org:${user.personalOrgId}:user:${user.userId}:note:${paginationIds[page - 1] ?? ""}`,
						expiration: undefined,
						metadata: undefined,
					},
				],
				list_complete: page >= 20,
				cursor: page >= 20 ? "" : `page-${page}`,
				cacheStatus: null,
			};
		});

		try {
			const paginated = await callMcp(
				"tools/call",
				{ name: "list_notes", arguments: { limit: 50 } },
				accessToken,
			);
			expect(paginated.status).toBe(200);
			const parsed = toolResultSchema.parse(paginated.json.result);
			expect(parsed.isError).not.toBe(true);
			expect(listSpy).toHaveBeenCalledTimes(20);
			const structured = z
				.object({ notes: z.array(z.object({ id: z.string() })), total: z.number() })
				.parse(parsed.structuredContent);
			expect(structured.total).toBe(20);
		} finally {
			listSpy.mockRestore();
		}

		const colonOrgId = "org:colon-invalid";
		await env.AUTH_DB.prepare(
			'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
		)
			.bind(colonOrgId, "Colon Invalid Org", "colon-invalid-org", new Date().toISOString())
			.run();
		await addMemberToOrg(colonOrgId, user.userId, "member");
		const colonCookie = await selectActiveOrg(user.cookie, colonOrgId);
		const colonTokens = await issueOAuthTokens({ clientId, cookie: colonCookie });
		const colonCreate = await callMcp(
			"tools/call",
			{
				name: "create_note",
				arguments: {
					title: "Colon scope",
					content: "Must be rejected before KV access.",
					tag: "other",
				},
			},
			colonTokens.accessToken,
		);
		expect(colonCreate.status).toBe(200);
		const colonTool = toolResultSchema.parse(colonCreate.json.result);
		expect(colonTool.isError).toBe(true);
	});

	it("serves all 6 OAuth discovery routes and rejects POST with 405", async () => {
		const paths = [
			"/.well-known/oauth-protected-resource",
			"/.well-known/oauth-protected-resource/mcp",
			"/.well-known/oauth-authorization-server",
			"/.well-known/oauth-authorization-server/api/auth",
			"/api/auth/.well-known/oauth-authorization-server",
			"/api/auth/.well-known/openid-configuration",
		];

		for (const path of paths) {
			const res = await callWorker(path);
			expect(res.status, path).toBe(200);
			expect(res.headers.get("content-type"), path).toContain("application/json");
			const doc = discoveryMetadataSchema.parse(await res.json());
			if (path.includes("protected-resource")) {
				expect(doc.resource).toBe(EXPECTED_RESOURCE);
				expect(doc.authorization_servers).toEqual([EXPECTED_ISSUER]);
			} else {
				expect(doc.issuer).toBe(EXPECTED_ISSUER);
				expect(typeof doc.authorization_endpoint).toBe("string");
				expect(typeof doc.token_endpoint).toBe("string");
				expect(typeof doc.jwks_uri).toBe("string");
			}

			const postRes = await callWorker(path, { method: "POST" });
			expect(postRes.status, `POST ${path}`).toBe(405);
			expect(postRes.headers.get("allow")).toBe("GET, HEAD");
		}
	});

	it("rejects unauthenticated, malformed, expired, wrong-aud, wrong-iss, and missing-orgId tokens", async () => {
		const alice = await createUser("Alice Gate", "alice-gate@example.com", "strong-pass-12345");
		const clientId = "mcp-gate-client";
		await registerOAuthClient(clientId);
		const tokens = await issueOAuthTokens({ clientId, cookie: alice.cookie });

		const claims = parseJwtClaims(tokens.accessToken);
		expect(claims.sub).toBe(alice.userId);
		expect(claims.orgId).toBe(alice.personalOrgId);
		expect(claims.azp).toBe(clientId);
		expect(claims.iss).toBe(EXPECTED_ISSUER);
		const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
		expect(audiences).toContain(EXPECTED_RESOURCE);
		expect(typeof claims.exp).toBe("number");
		expect(typeof claims.iat).toBe("number");
		expect(Number(claims.exp)).toBeGreaterThan(Number(claims.iat));

		// Unauthenticated -> 401 with RFC 9728 WWW-Authenticate
		const unauth = await callMcp("tools/list", {});
		expect(unauth.status).toBe(401);
		expect(unauth.headers.get("www-authenticate")).toContain("resource_metadata");

		// Malformed token -> 401
		const malformed = await callMcp("tools/list", {}, "not-a-valid-jwt");
		expect(malformed.status).toBe(401);

		// Forged signature -> 401 (flip the first byte deterministically so tampering always changes it)
		const tamperedParts = tokens.accessToken.split(".");
		const originalSig = tamperedParts[2] ?? "";
		tamperedParts[2] = `${originalSig.startsWith("A") ? "B" : "A"}${originalSig.slice(1)}`;
		const forged = await callMcp("tools/list", {}, tamperedParts.join("."));
		expect(forged.status).toBe(401);

		const now = Math.floor(Date.now() / 1000);
		// Expired -> 401
		const expiredJwt = await signJwtWithStoredKey({
			sub: alice.userId,
			azp: clientId,
			orgId: alice.personalOrgId,
			iss: EXPECTED_ISSUER,
			aud: EXPECTED_RESOURCE,
			iat: now - 3600,
			exp: now - 60,
		});
		expect((await callMcp("tools/list", {}, expiredJwt)).status).toBe(401);

		// Wrong audience -> 401
		const wrongAudJwt = await signJwtWithStoredKey({
			sub: alice.userId,
			azp: clientId,
			orgId: alice.personalOrgId,
			iss: EXPECTED_ISSUER,
			aud: "https://other.example.com/mcp",
			iat: now,
			exp: now + 600,
		});
		expect((await callMcp("tools/list", {}, wrongAudJwt)).status).toBe(401);

		// Wrong issuer -> 401
		const wrongIssJwt = await signJwtWithStoredKey({
			sub: alice.userId,
			azp: clientId,
			orgId: alice.personalOrgId,
			iss: "https://evil.example.com/api/auth",
			aud: EXPECTED_RESOURCE,
			iat: now,
			exp: now + 600,
		});
		expect((await callMcp("tools/list", {}, wrongIssJwt)).status).toBe(401);

		// Missing orgId -> 403
		const missingOrgJwt = await signJwtWithStoredKey({
			sub: alice.userId,
			azp: clientId,
			iss: EXPECTED_ISSUER,
			aud: EXPECTED_RESOURCE,
			iat: now,
			exp: now + 600,
		});
		const missingOrgRes = await callMcp("tools/list", {}, missingOrgJwt);
		expect(missingOrgRes.status).toBe(403);

		// Refresh token preserves orgId and works against /mcp
		expect(typeof tokens.refreshToken).toBe("string");
		const refreshBody = new URLSearchParams({
			grant_type: "refresh_token",
			client_id: clientId,
			refresh_token: tokens.refreshToken ?? "",
			resource: EXPECTED_RESOURCE,
		});
		const refreshRes = await callWorker("/api/auth/oauth2/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: refreshBody.toString(),
		});
		expect(refreshRes.status).toBe(200);
		const refreshed = await refreshRes.json<{ access_token: string }>();
		const refreshedClaims = parseJwtClaims(refreshed.access_token);
		expect(refreshedClaims.orgId).toBe(alice.personalOrgId);
		const refreshedAudiences = Array.isArray(refreshedClaims.aud)
			? refreshedClaims.aud
			: [refreshedClaims.aud];
		expect(refreshedAudiences).toContain(EXPECTED_RESOURCE);
		const refreshedListRes = await callMcp("tools/list", {}, refreshed.access_token);
		expect(refreshedListRes.status, JSON.stringify(refreshedListRes.json)).toBe(200);
	});

	it("fails closed on invalid roles, mismatched consent referenceId, demotion, and revocation", async () => {
		const user = await createUser("Role User", "role-user@example.com", "strong-pass-12345");
		const otherUser = await createUser("Other Admin", "other-admin@example.com", "strong-pass-12345");
		const secondOrgUser = await createUser(
			"Second Shared User",
			"second-shared-user@example.com",
			"strong-pass-12345",
		);
		const clientId = "mcp-role-client";
		await registerOAuthClient(clientId);

		// Create a shared company org where user is admin and otherUser is member
		const companyId = "org_acme_roles";
		await env.AUTH_DB.prepare(
			'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
		)
			.bind(companyId, "Acme Roles", "acme-roles", new Date().toISOString())
			.run();
		await addMemberToOrg(companyId, user.userId, "admin");
		await addMemberToOrg(companyId, otherUser.userId, "member");

		const secondCompanyId = "org_acme_second_shared";
		await env.AUTH_DB.prepare(
			'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
		)
			.bind(
				secondCompanyId,
				"Acme Second Shared",
				"acme-second-shared",
				new Date().toISOString(),
			)
			.run();
		await addMemberToOrg(secondCompanyId, secondOrgUser.userId, "admin");

		const activeCookie = await selectActiveOrg(user.cookie, companyId);
		const { accessToken } = await issueOAuthTokens({ clientId, cookie: activeCookie });

		// Initially admin -> list_company_members succeeds with only Acme Roles members
		const adminRes = await callMcp("tools/call", {
			name: "list_company_members",
			arguments: {},
		}, accessToken);
		expect(adminRes.status, JSON.stringify(adminRes.json)).toBe(200);
		const adminTool = toolResultSchema.parse(adminRes.json.result);
		expect(adminTool.isError).not.toBe(true);
		const adminStructured = adminMembersStructuredSchema.parse(adminTool.structuredContent);
		expect(adminStructured.total).toBe(2);
		expect(adminStructured.members.map((m) => m.userId).sort((a, b) => a.localeCompare(b))).toEqual(
			[user.userId, otherUser.userId].sort((a, b) => a.localeCompare(b)),
		);
		expect(adminStructured.members.map((m) => m.userId)).not.toContain(secondOrgUser.userId);
		expect(JSON.stringify(adminTool)).not.toContain("password");

		// Reject client-supplied identity args
		for (const badArgs of [
			{ organizationId: otherUser.personalOrgId },
			{ orgId: otherUser.personalOrgId },
			{ userId: otherUser.userId },
			{ role: "admin" },
		]) {
			const badRes = await callMcp("tools/call", {
				name: "list_company_members",
				arguments: badArgs,
			}, accessToken);
			expect(badRes.status).toBe(200);
			const parsed = toolResultSchema.parse(badRes.json.result);
			expect(parsed.isError).toBe(true);
		}

		// Live demotion to member -> immediate effect on same unexpired token
		await env.AUTH_DB.prepare(
			'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind("member", companyId, user.userId)
			.run();
		const demotedRes = await callMcp("tools/call", {
			name: "list_company_members",
			arguments: {},
		}, accessToken);
		expect(demotedRes.status).toBe(200);
		const demotedTool = toolResultSchema.parse(demotedRes.json.result);
		expect(demotedTool.isError).toBe(true);
		expect(demotedTool.content[0]?.text).toContain("Forbidden (403)");
		expect(demotedTool.structuredContent).toBeUndefined();

		// Invalid roles ("owner", "superadmin", "") -> 403 before MCP handler
		for (const invalidRole of ["owner", "superadmin", ""]) {
			await env.AUTH_DB.prepare(
				'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
			)
				.bind(invalidRole, companyId, user.userId)
				.run();
			const invalidRoleRes = await callMcp("tools/list", {}, accessToken);
			expect(invalidRoleRes.status, `role=${invalidRole}`).toBe(403);
		}

		// Restore valid admin role, then mismatch oauthConsent.referenceId -> 403
		await env.AUTH_DB.prepare(
			'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind("admin", companyId, user.userId)
			.run();
		await env.AUTH_DB.prepare(
			'UPDATE "oauthConsent" SET "referenceId" = ? WHERE "userId" = ? AND "clientId" = ?',
		)
			.bind(user.personalOrgId, user.userId, clientId)
			.run();
		expect((await callMcp("tools/list", {}, accessToken)).status).toBe(403);

		// Restore consent referenceId, then revoke membership -> immediate 403
		await env.AUTH_DB.prepare(
			'UPDATE "oauthConsent" SET "referenceId" = ? WHERE "userId" = ? AND "clientId" = ?',
		)
			.bind(companyId, user.userId, clientId)
			.run();
		await env.AUTH_DB.prepare(
			'DELETE FROM "member" WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind(companyId, user.userId)
			.run();
		expect((await callMcp("tools/list", {}, accessToken)).status).toBe(403);
	});

	it("isolates KV notes and note://{id} resources strictly by (orgId, userId)", async () => {
		const alice = await createUser("Alice Iso", "alice-iso@example.com", "strong-pass-12345");
		const bob = await createUser("Bob Iso", "bob-iso@example.com", "strong-pass-12345");
		const sharedOrgId = "org_shared_iso";
		await env.AUTH_DB.prepare(
			'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
		)
			.bind(sharedOrgId, "Shared Iso", "shared-iso", new Date().toISOString())
			.run();
		await addMemberToOrg(sharedOrgId, alice.userId, "admin");
		await addMemberToOrg(sharedOrgId, bob.userId, "member");

		const clientId = "mcp-iso-client";
		await registerOAuthClient(clientId);

		// Issue personal-org token BEFORE switching Alice's server-side session to sharedOrgId.
		// Switching active org afterward must not rebind the already-issued personal token.
		const alicePersonalToken = (await issueOAuthTokens({ clientId, cookie: alice.cookie }))
			.accessToken;
		expect(parseJwtClaims(alicePersonalToken).orgId).toBe(alice.personalOrgId);

		const aliceSharedCookie = await selectActiveOrg(alice.cookie, sharedOrgId);
		const bobSharedCookie = await selectActiveOrg(bob.cookie, sharedOrgId);
		const aliceSharedToken = (await issueOAuthTokens({ clientId, cookie: aliceSharedCookie }))
			.accessToken;
		const bobSharedToken = (await issueOAuthTokens({ clientId, cookie: bobSharedCookie }))
			.accessToken;
		expect(parseJwtClaims(aliceSharedToken).orgId).toBe(sharedOrgId);
		expect(parseJwtClaims(bobSharedToken).orgId).toBe(sharedOrgId);

		// Seed a legacy unprefixed note:<id> entry that must remain unreachable
		const legacyId = crypto.randomUUID();
		await env.NOTES.put(
			`note:${legacyId}`,
			JSON.stringify({
				id: legacyId,
				title: "Legacy Note",
				content: "Should never appear",
				tag: "other",
				createdAt: new Date().toISOString(),
			}),
		);

		// Alice creates a note in sharedOrgId
		const createRes = await callMcp("tools/call", {
			name: "create_note",
			arguments: {
				title: "Alice Shared Note",
				content: "Private to Alice in shared org.",
				tag: "account",
			},
		}, aliceSharedToken);
		expect(createRes.status, JSON.stringify(createRes.json)).toBe(200);
		const created = toolResultSchema.parse(createRes.json.result);
		const noteId = createdNoteStructuredSchema.parse(created.structuredContent).note.id;

		// Confirm exact scoped KV key
		const expectedKvKey = `org:${sharedOrgId}:user:${alice.userId}:note:${noteId}`;
		expect(await env.NOTES.get(expectedKvKey, "json")).not.toBeNull();
		expect(await env.NOTES.get(`note:${noteId}`, "json")).toBeNull();

		// Bob in the SAME org cannot list, read, delete, or fetch resource for Alice's note
		const bobList = toolResultSchema.parse(
			(await callMcp("tools/call", { name: "list_notes", arguments: {} }, bobSharedToken)).json
				.result,
		);
		expect(bobList.structuredContent).toEqual({ notes: [], total: 0, hasMore: false });

		const bobGet = toolResultSchema.parse(
			(await callMcp("tools/call", { name: "get_note", arguments: { id: noteId } }, bobSharedToken))
				.json.result,
		);
		expect(bobGet.isError).toBe(true);

		const bobDelete = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{ name: "delete_note", arguments: { id: noteId } },
					bobSharedToken,
				)
			).json.result,
		);
		expect(bobDelete.isError).toBe(true);

		const bobResources = await callMcp<{ resources: Array<{ uri: string }> }>(
			"resources/list",
			{},
			bobSharedToken,
		);
		expect(bobResources.json.result?.resources).toEqual([]);

		const bobReadResource = await callMcp(
			"resources/read",
			{ uri: `note://${noteId}` },
			bobSharedToken,
		);
		expect(bobReadResource.json.error?.code).toBe(-32_602);

		// Alice in her PERSONAL org cannot list, get, delete, or read her note from sharedOrgId
		const alicePersonalList = toolResultSchema.parse(
			(await callMcp("tools/call", { name: "list_notes", arguments: {} }, alicePersonalToken)).json
				.result,
		);
		expect(alicePersonalList.structuredContent).toEqual({ notes: [], total: 0, hasMore: false });

		const alicePersonalGet = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{ name: "get_note", arguments: { id: noteId } },
					alicePersonalToken,
				)
			).json.result,
		);
		expect(alicePersonalGet.isError).toBe(true);
		expect(alicePersonalGet.structuredContent).toBeUndefined();
		expect(JSON.stringify(alicePersonalGet)).not.toContain("Private to Alice in shared org.");

		const alicePersonalDelete = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{ name: "delete_note", arguments: { id: noteId } },
					alicePersonalToken,
				)
			).json.result,
		);
		expect(alicePersonalDelete.isError).toBe(true);
		expect(alicePersonalDelete.structuredContent).toBeUndefined();

		const alicePersonalResources = await callMcp<{ resources: Array<{ uri: string }> }>(
			"resources/list",
			{},
			alicePersonalToken,
		);
		expect(alicePersonalResources.json.result?.resources).toEqual([]);

		const alicePersonalReadResource = await callMcp(
			"resources/read",
			{ uri: `note://${noteId}` },
			alicePersonalToken,
		);
		expect(alicePersonalReadResource.json.error?.code).toBe(-32_602);
		expect(alicePersonalReadResource.json.result).toBeUndefined();

		// Confirm the shared-org note remains completely intact in KV and readable in sharedOrgId
		expect(await env.NOTES.get(expectedKvKey, "json")).toMatchObject({
			id: noteId,
			title: "Alice Shared Note",
			content: "Private to Alice in shared org.",
			tag: "account",
		});

		// Legacy note is unreachable by Alice in sharedOrgId
		const legacyGet = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{ name: "get_note", arguments: { id: legacyId } },
					aliceSharedToken,
				)
			).json.result,
		);
		expect(legacyGet.isError).toBe(true);

		// Alice in sharedOrgId can still read her own resource
		const aliceReadResource = await callMcp<{ contents: Array<{ text: string }> }>(
			"resources/read",
			{ uri: `note://${noteId}` },
			aliceSharedToken,
		);
		expect(aliceReadResource.json.result?.contents[0]?.text).toContain(
			"Private to Alice in shared org.",
		);
	});

	it("serves the public MCP Inspector CIMD metadata document with GET/HEAD and rejects other methods", async () => {
		const expectedUrl = `${LOCAL_ORIGIN}/oauth/mcp-inspector-client.json`;
		const metadataPath = "/oauth/mcp-inspector-client.json";
		const cimdMetadataSchema = z.strictObject({
			client_id: z.string(),
			client_name: z.string(),
			redirect_uris: z.array(z.string()),
			grant_types: z.array(z.string()),
			response_types: z.array(z.string()),
			token_endpoint_auth_method: z.string(),
			application_type: z.string(),
		});

		const getRes = await callWorker(metadataPath);
		expect(getRes.status).toBe(200);
		expect(getRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(getRes.headers.get("cache-control")).toBe("public, max-age=3600");
		expect(getRes.headers.get("x-content-type-options")).toBe("nosniff");

		const bodyText = await getRes.text();
		const byteLength = new TextEncoder().encode(bodyText).byteLength;
		expect(byteLength).toBeGreaterThan(0);
		expect(byteLength).toBeLessThanOrEqual(5120);
		expect(getRes.headers.get("content-length")).toBe(String(byteLength));

		const parsed = cimdMetadataSchema.parse(JSON.parse(bodyText));
		expect(parsed).toEqual({
			client_id: expectedUrl,
			client_name: "MCP Inspector",
			redirect_uris: ["http://127.0.0.1:6274/oauth/callback"],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
			application_type: "native",
		});

		const headRes = await callWorker(metadataPath, { method: "HEAD" });
		expect(headRes.status).toBe(200);
		expect(headRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(headRes.headers.get("cache-control")).toBe("public, max-age=3600");
		expect(headRes.headers.get("x-content-type-options")).toBe("nosniff");
		expect(headRes.headers.get("content-length")).toBe(String(byteLength));
		expect(await headRes.text()).toBe("");

		for (const method of ["POST", "PUT", "DELETE"]) {
			const rejected = await callWorker(metadataPath, { method });
			expect(rejected.status, method).toBe(405);
			expect(rejected.headers.get("allow"), method).toBe("GET, HEAD");
		}
	});

	it("completes an in-process OAuth flow for the MCP Inspector CIMD client", async () => {
		const inspectorUser = await createUser(
			"MCP Inspector CIMD",
			"mcp-inspector-cimd@example.com",
			"strong-pass-12345",
			CIMD_WORKER_ORIGIN,
		);
		const tokens = await issueCimdMcpInspectorTokens(inspectorUser.cookie);

		const claims = parseJwtClaims(tokens.accessToken);
		expect(claims.azp).toBe(MCP_INSPECTOR_CLIENT_ID);
		expect(claims.orgId).toBe(inspectorUser.personalOrgId);
		expect(claims.iss).toBe(`${CIMD_WORKER_ORIGIN}/api/auth`);
		const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
		expect(audiences).toContain(`${CIMD_WORKER_ORIGIN}/mcp`);

		const mcpResponse = await callMcp(
			"tools/list",
			{},
			tokens.accessToken,
			z.custom(),
			CIMD_WORKER_ORIGIN,
		);
		expect(mcpResponse.status).toBe(200);
		expect(typeof tokens.refreshToken).toBe("string");
	});

	it("blocks refresh-token issuance after membership revocation or invalid role while allowing active admin and member refreshes", async () => {
		const tokenSuccessSchema = z.object({
			access_token: z.string().min(1),
			refresh_token: z.string().min(1).optional(),
		});
		const companyId = "org_refresh_guard";
		const clientId = "mcp-refresh-guard-client";
		await registerOAuthClient(clientId);
		await env.AUTH_DB.prepare(
			'INSERT INTO "organization" ("id", "name", "slug", "logo", "createdAt", "metadata") VALUES (?, ?, ?, NULL, ?, NULL)',
		)
			.bind(companyId, "Refresh Guard Org", "refresh-guard-org", new Date().toISOString())
			.run();

		async function exchangeRefreshToken(refreshToken: string) {
			const body = new URLSearchParams({
				grant_type: "refresh_token",
				client_id: clientId,
				refresh_token: refreshToken,
				resource: EXPECTED_RESOURCE,
			});
			return callWorker("/api/auth/oauth2/token", {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: body.toString(),
			});
		}

		// Case 1: Active admin can refresh, then demoted active member can also refresh
		const activeUser = await createUser(
			"Refresh Active",
			"refresh-active@example.com",
			"strong-pass-12345",
		);
		await addMemberToOrg(companyId, activeUser.userId, "admin");
		const activeCookie = await selectActiveOrg(activeUser.cookie, companyId);
		const initialTokens = await issueOAuthTokens({ clientId, cookie: activeCookie });
		expect(parseJwtClaims(initialTokens.accessToken).orgId).toBe(companyId);
		expect(typeof initialTokens.refreshToken).toBe("string");

		const adminRefreshRes = await exchangeRefreshToken(initialTokens.refreshToken ?? "");
		expect(adminRefreshRes.status).toBe(200);
		const adminRefreshed = tokenSuccessSchema.parse(await adminRefreshRes.json());
		expect(parseJwtClaims(adminRefreshed.access_token).orgId).toBe(companyId);
		expect((await callMcp("tools/list", {}, adminRefreshed.access_token)).status).toBe(200);

		await env.AUTH_DB.prepare(
			'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind("member", companyId, activeUser.userId)
			.run();
		const memberRefreshToken = adminRefreshed.refresh_token ?? initialTokens.refreshToken ?? "";
		const memberRefreshRes = await exchangeRefreshToken(memberRefreshToken);
		expect(memberRefreshRes.status).toBe(200);
		const memberRefreshed = tokenSuccessSchema.parse(await memberRefreshRes.json());
		expect(parseJwtClaims(memberRefreshed.access_token).orgId).toBe(companyId);
		expect((await callMcp("tools/list", {}, memberRefreshed.access_token)).status).toBe(200);
		const memberListTool = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{ name: "list_company_members", arguments: {} },
					memberRefreshed.access_token,
				)
			).json.result,
		);
		expect(memberListTool.isError).toBe(true);

		// Case 2: Invalid role ("owner") blocks refresh-token exchange (no access_token issued)
		const roleUser = await createUser(
			"Refresh Invalid Role",
			"refresh-invalid-role@example.com",
			"strong-pass-12345",
		);
		await addMemberToOrg(companyId, roleUser.userId, "admin");
		const roleCookie = await selectActiveOrg(roleUser.cookie, companyId);
		const roleTokens = await issueOAuthTokens({ clientId, cookie: roleCookie });
		expect(typeof roleTokens.refreshToken).toBe("string");

		await env.AUTH_DB.prepare(
			'UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind("owner", companyId, roleUser.userId)
			.run();
		const invalidRoleRefreshRes = await exchangeRefreshToken(roleTokens.refreshToken ?? "");
		expect(invalidRoleRefreshRes.status).toBeGreaterThanOrEqual(400);
		const invalidRoleText = await invalidRoleRefreshRes.text();
		expect(invalidRoleText).not.toContain('"access_token"');

		// Case 3: Revoked membership blocks refresh-token exchange (no access_token issued)
		const revokedUser = await createUser(
			"Refresh Revoked",
			"refresh-revoked@example.com",
			"strong-pass-12345",
		);
		await addMemberToOrg(companyId, revokedUser.userId, "member");
		const revokedCookie = await selectActiveOrg(revokedUser.cookie, companyId);
		const revokedTokens = await issueOAuthTokens({ clientId, cookie: revokedCookie });
		expect(typeof revokedTokens.refreshToken).toBe("string");

		await env.AUTH_DB.prepare(
			'DELETE FROM "member" WHERE "organizationId" = ? AND "userId" = ?',
		)
			.bind(companyId, revokedUser.userId)
			.run();
		const revokedRefreshRes = await exchangeRefreshToken(revokedTokens.refreshToken ?? "");
		expect(revokedRefreshRes.status).toBeGreaterThanOrEqual(400);
		const revokedText = await revokedRefreshRes.text();
		expect(revokedText).not.toContain('"access_token"');
	});

	it("rejects missing azp, alg:none, Basic auth, empty/malformed Bearer, and duplicate Authorization headers", async () => {
		const user = await createUser(
			"Header Guard",
			"header-guard@example.com",
			"strong-pass-12345",
		);
		const clientId = "mcp-header-guard-client";
		await registerOAuthClient(clientId);
		const { accessToken: validToken } = await issueOAuthTokens({ clientId, cookie: user.cookie });

		// Sanity check: valid OAuth access token works
		expect((await postMcpWithAuthHeaders([`Bearer ${validToken}`])).status).toBe(200);

		const now = Math.floor(Date.now() / 1000);

		// 1. Correctly signed token missing azp -> 401
		const missingAzpJwt = await signJwtWithStoredKey({
			sub: user.userId,
			orgId: user.personalOrgId,
			iss: EXPECTED_ISSUER,
			aud: EXPECTED_RESOURCE,
			iat: now,
			exp: now + 600,
		});
		const missingAzpRes = await postMcpWithAuthHeaders([`Bearer ${missingAzpJwt}`]);
		expect(missingAzpRes.status).toBe(401);
		expect(missingAzpRes.headers.get("www-authenticate")).toContain("resource_metadata");

		// 2. JWT with alg: "none" (unsigned and with trailing non-empty signature) -> 401
		const encoder = new TextEncoder();
		const noneHeaderB64 = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: "none", typ: "JWT" })));
		const nonePayloadB64 = bytesToBase64Url(
			encoder.encode(
				JSON.stringify({
					sub: user.userId,
					azp: clientId,
					orgId: user.personalOrgId,
					iss: EXPECTED_ISSUER,
					aud: EXPECTED_RESOURCE,
					iat: now,
					exp: now + 600,
				}),
			),
		);
		expect((await postMcpWithAuthHeaders([`Bearer ${noneHeaderB64}.${nonePayloadB64}.`])).status).toBe(401);
		expect(
			(await postMcpWithAuthHeaders([`Bearer ${noneHeaderB64}.${nonePayloadB64}.sig`])).status,
		).toBe(401);

		// 3. Basic auth -> 401
		expect((await postMcpWithAuthHeaders(["Basic dXNlcjpwYXNz"])).status).toBe(401);

		// 4. Empty Bearer token -> 401
		expect((await postMcpWithAuthHeaders(["Bearer"])).status).toBe(401);
		expect((await postMcpWithAuthHeaders(["Bearer "])).status).toBe(401);

		// 5. Malformed Bearer tokens and wrong scheme -> 401
		expect((await postMcpWithAuthHeaders(["Bearer a.b"])).status).toBe(401);
		expect((await postMcpWithAuthHeaders([`Bearer ${validToken} extra`])).status).toBe(401);
		expect((await postMcpWithAuthHeaders([`Token ${validToken}`])).status).toBe(401);

		// 6. Duplicate Authorization headers cannot bypass authentication -> 401
		expect(
			(await postMcpWithAuthHeaders(["Bearer invalid.token.here", `Bearer ${validToken}`])).status,
		).toBe(401);
		expect(
			(await postMcpWithAuthHeaders([`Bearer ${validToken}`, "Bearer invalid.token.here"])).status,
		).toBe(401);
		expect(
			(await postMcpWithAuthHeaders(["Basic dXNlcjpwYXNz", `Bearer ${validToken}`])).status,
		).toBe(401);
		expect(
			(await postMcpWithAuthHeaders([`Bearer ${validToken}`, `Bearer ${validToken}`])).status,
		).toBe(401);
	});

	it("ignores spoofed identity arguments on all four notes tools and keeps KV scoped to the authenticated context", async () => {
		const alice = await createUser("Alice Args", "alice-args@example.com", "strong-pass-12345");
		const bob = await createUser("Bob Args", "bob-args@example.com", "strong-pass-12345");
		const clientId = "mcp-notes-args-client";
		await registerOAuthClient(clientId);

		const aliceToken = (await issueOAuthTokens({ clientId, cookie: alice.cookie })).accessToken;
		const bobToken = (await issueOAuthTokens({ clientId, cookie: bob.cookie })).accessToken;

		// Seed Bob's private note in Bob's personal org
		const bobCreate = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{
						name: "create_note",
						arguments: {
							title: "Bob Private Note",
							content: "Bob-only secret text.",
							tag: "account",
						},
					},
					bobToken,
				)
			).json.result,
		);
		const bobNoteId = createdNoteStructuredSchema.parse(bobCreate.structuredContent).note.id;
		const bobKvKey = `org:${bob.personalOrgId}:user:${bob.userId}:note:${bobNoteId}`;
		expect(await env.NOTES.get(bobKvKey, "json")).not.toBeNull();

		// 1. create_note with spoofed Bob identity writes ONLY under Alice's scoped prefix
		const aliceCreateRes = await callMcp(
			"tools/call",
			{
				name: "create_note",
				arguments: {
					title: "Alice Spoofed Args Note",
					content: "Should land in Alice scope only.",
					tag: "pricing",
					organizationId: bob.personalOrgId,
					orgId: bob.personalOrgId,
					userId: bob.userId,
					role: "admin",
				},
			},
			aliceToken,
		);
		expect(aliceCreateRes.status).toBe(200);
		const aliceCreate = toolResultSchema.parse(aliceCreateRes.json.result);
		expect(aliceCreate.isError).toBe(true);
		expect(aliceCreate.structuredContent).toBeUndefined();
		expect(aliceCreate.content[0]?.text).toContain("Unrecognized key");

		// 2. list_notes rejects spoofed identity fields instead of stripping them
		const aliceList = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{
						name: "list_notes",
						arguments: {
							organizationId: bob.personalOrgId,
							orgId: bob.personalOrgId,
							userId: bob.userId,
						},
					},
					aliceToken,
				)
			).json.result,
		);
		expect(aliceList.isError).toBe(true);
		expect(aliceList.structuredContent).toBeUndefined();
		expect(aliceList.content[0]?.text).toContain("Unrecognized key");

		// 3. get_note with spoofed Bob identity cannot read Bob's note
		const aliceGetBob = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{
						name: "get_note",
						arguments: {
							id: bobNoteId,
							organizationId: bob.personalOrgId,
							orgId: bob.personalOrgId,
							userId: bob.userId,
						},
					},
					aliceToken,
				)
			).json.result,
		);
		expect(aliceGetBob.isError).toBe(true);
		expect(aliceGetBob.structuredContent).toBeUndefined();
		expect(JSON.stringify(aliceGetBob)).not.toContain("Bob-only secret text.");

		// 4. delete_note with spoofed Bob identity cannot delete Bob's note
		const aliceDeleteBob = toolResultSchema.parse(
			(
				await callMcp(
					"tools/call",
					{
						name: "delete_note",
						arguments: {
							id: bobNoteId,
							organizationId: bob.personalOrgId,
							orgId: bob.personalOrgId,
							userId: bob.userId,
						},
					},
					aliceToken,
				)
			).json.result,
		);
		expect(aliceDeleteBob.isError).toBe(true);
		expect(aliceDeleteBob.structuredContent).toBeUndefined();

		// Verify Bob's note remains completely intact in KV
		expect(await env.NOTES.get(bobKvKey, "json")).toMatchObject({
			id: bobNoteId,
			title: "Bob Private Note",
			content: "Bob-only secret text.",
			tag: "account",
		});
	});
});
