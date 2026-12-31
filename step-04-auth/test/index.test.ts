import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vite-plus/test";
import { z } from "zod";
import type { AuthEnv } from "../src/auth.ts";
import worker from "../src/index.ts";

const MCP_ORIGIN = "https://example.com";
const MCP_URL = `${MCP_ORIGIN}/mcp`;
const CALLBACK_URI = "https://client.example.com/oauth/callback";
const TEST_AUTH_SECRET = "test-only-auth-secret-not-for-production-use-012345";
const PROTOCOL_VERSION = "2026-07-28";
const INVALID_PARAMS_CODE = -32_602;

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
		BETTER_AUTH_URL: MCP_ORIGIN,
		BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
	};
}

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function extractHiddenValue(html: string, id: string): string {
	const match = html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`));
	if (!match?.[1]) {
		throw new Error(`Missing hidden field ${id}`);
	}
	return match[1]
		.replaceAll("&amp;", "&")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'");
}

let accessToken = "";

async function callAuthWorker(path: string, init: RequestInit = {}): Promise<Response> {
	return worker.fetch(new Request(`${MCP_ORIGIN}${path}`, init), makeTestEnv(), noopCtx);
}

beforeAll(async () => {
	await env.AUTH_DB.batch(SCHEMA_STATEMENTS.map((sql) => env.AUTH_DB.prepare(sql)));
	await import("../src/auth.ts");

	const signup = await callAuthWorker("/api/auth/sign-up/email", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: MCP_ORIGIN,
		},
		body: JSON.stringify({
			name: "Notes Tester",
			email: "notes-tester@example.com",
			password: "strong-notes-password-123",
		}),
	});
	expect(signup.status).toBe(200);
	const cookie = (signup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
	const now = new Date().toISOString();
	const clientId = "notes-test-client";

	await env.AUTH_DB.batch([
		env.AUTH_DB.prepare(
			'INSERT OR IGNORE INTO "oauthResource" ("id", "identifier", "name", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)',
		).bind("res_notes_mcp", MCP_URL, "MCP Server", now, now),
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO "oauthClient" (
				"id", "clientId", "disabled", "skipConsent", "redirectUris",
				"tokenEndpointAuthMethod", "applicationType", "grantTypes",
				"responseTypes", "requirePKCE", "name", "createdAt", "updatedAt"
			) VALUES (?, ?, 0, 0, ?, 'none', 'web', '["authorization_code"]', '["code"]', 1, 'Notes Test Client', ?, ?)`,
		).bind(`rec_${clientId}`, clientId, JSON.stringify([CALLBACK_URI]), now, now),
		env.AUTH_DB.prepare(
			'INSERT OR IGNORE INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") VALUES (?, ?, ?, ?)',
		).bind(`cr_${clientId}`, clientId, MCP_URL, now),
	]);

	const verifierBytes = new Uint8Array(32);
	crypto.getRandomValues(verifierBytes);
	const codeVerifier = bytesToBase64Url(verifierBytes);
	const challengeDigest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(codeVerifier),
	);
	const codeChallenge = bytesToBase64Url(new Uint8Array(challengeDigest));
	const authorizeParams = new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: CALLBACK_URI,
		scope: "openid profile email",
		resource: MCP_URL,
		state: "notes-test-state",
		code_challenge: codeChallenge,
		code_challenge_method: "S256",
		prompt: "consent",
	});
	const authorizeRes = await callAuthWorker(
		`/api/auth/oauth2/authorize?${authorizeParams.toString()}`,
		{ headers: { Cookie: cookie }, redirect: "manual" },
	);
	expect(authorizeRes.status).toBe(302);
	const consentUrl = new URL(authorizeRes.headers.get("location") ?? "", MCP_ORIGIN);
	const consentHtml = await (
		await callAuthWorker(`${consentUrl.pathname}${consentUrl.search}`, {
			headers: { Cookie: cookie },
		})
	).text();
	const consentPost = await callAuthWorker("/consent", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Origin: MCP_ORIGIN,
			Cookie: cookie,
		},
		body: JSON.stringify({
			accept: true,
			oauth_query: extractHiddenValue(consentHtml, "oauth-query"),
			consent_context: extractHiddenValue(consentHtml, "consent-context"),
		}),
	});
	expect(consentPost.status).toBe(200);
	const callbackUrl = new URL((await consentPost.json<{ url: string }>()).url);
	const code = callbackUrl.searchParams.get("code") ?? "";
	const tokenRes = await callAuthWorker("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			client_id: clientId,
			code,
			redirect_uri: CALLBACK_URI,
			code_verifier: codeVerifier,
			resource: MCP_URL,
		}).toString(),
	});
	expect(tokenRes.status).toBe(200);
	accessToken = (await tokenRes.json<{ access_token: string }>()).access_token;
}, 20_000);

type ToolCallResult = {
	content: Array<{ type: string; text?: string }>;
	structuredContent?: unknown;
	isError?: boolean;
};

type JsonSchema = {
	type?: string;
	properties?: Record<string, JsonSchema>;
	required?: string[];
	items?: JsonSchema;
	enum?: string[];
	maxLength?: number;
	maximum?: number;
};

type ToolAnnotations = {
	title?: string;
	readOnlyHint?: boolean;
	destructiveHint?: boolean;
	idempotentHint?: boolean;
	openWorldHint?: boolean;
};

type ToolSchema = {
	description?: string;
	inputSchema?: JsonSchema;
	outputSchema?: JsonSchema;
	annotations?: ToolAnnotations;
};

type StoredNote = {
	id: string;
	title: string;
	content: string;
	tag: string;
	createdAt: string;
};

type NoteSummary = {
	id: string;
	title: string;
	tag: string;
	createdAt: string;
};

type ListNotesOutput = {
	notes: NoteSummary[];
	total: number;
	hasMore: boolean;
};

type SubscriptionFilterInput = {
	toolsListChanged?: boolean;
	promptsListChanged?: boolean;
	resourcesListChanged?: boolean;
	resourceSubscriptions?: Array<string>;
};

const sseNotificationSchema = z.object({
	method: z.string().optional(),
	params: z
		.object({
			notifications: z
				.object({
					toolsListChanged: z.boolean().optional(),
					promptsListChanged: z.boolean().optional(),
					resourcesListChanged: z.boolean().optional(),
					resourceSubscriptions: z.array(z.string()).optional(),
				})
				.optional(),
			_meta: z
				.object({
					"io.modelcontextprotocol/subscriptionId": z.string().optional(),
				})
				.optional(),
		})
		.optional(),
});

type SseNotification = z.infer<typeof sseNotificationSchema>;

type McpJsonRpcMessage<T> = {
	result?: T;
	error?: { code: number; message: string; data?: unknown };
	method?: string;
	params?: SseNotification["params"];
};

async function postMcpRaw<T>(
	method: string,
	params: Record<string, unknown> = {},
	id: string | number = 1,
): Promise<McpJsonRpcMessage<T>> {
	const requestHeaders: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
		Authorization: `Bearer ${accessToken}`,
	};

	if (typeof params.name === "string") {
		requestHeaders["Mcp-Name"] = params.name;
	} else if (typeof params.uri === "string") {
		requestHeaders["Mcp-Name"] = params.uri;
	}

	const response = await worker.fetch(
		new Request(MCP_URL, {
			method: "POST",
			headers: requestHeaders,
			body: JSON.stringify({
				jsonrpc: "2.0",
				id,
				method,
				params: {
					...params,
					_meta: {
						"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
		makeTestEnv(),
		noopCtx,
	);

	if (response.status !== 200) {
		throw new Error(`MCP request failed with ${response.status}: ${await response.text()}`);
	}

	const body = await response.text();
	const contentType = response.headers.get("content-type") ?? "";
	const rawMessage = contentType.includes("text/event-stream")
		? body
				.split(/\r?\n/)
				.find((line) => line.startsWith("data: "))
				?.slice("data: ".length)
		: body;

	expect(rawMessage).toBeDefined();

	return JSON.parse(rawMessage ?? "") as McpJsonRpcMessage<T>;
}

async function postMcp<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
	const message = await postMcpRaw<T>(method, params);

	expect(message.error).toBeUndefined();

	if (message.result === undefined) {
		throw new Error("MCP response did not include a result");
	}

	return message.result;
}

type SseReader = {
	nextMessage: (timeoutMs?: number) => Promise<SseNotification | null>;
	close: () => Promise<void>;
};

async function openSubscription(notifications: SubscriptionFilterInput): Promise<SseReader> {
	const controller = new AbortController();
	const response = await worker.fetch(
		new Request(MCP_URL, {
			method: "POST",
			signal: controller.signal,
			headers: {
				"Content-Type": "application/json",
				Accept: "text/event-stream",
				"MCP-Protocol-Version": PROTOCOL_VERSION,
				"Mcp-Method": "subscriptions/listen",
				Authorization: `Bearer ${accessToken}`,
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: "sub-test-1",
				method: "subscriptions/listen",
				params: {
					notifications,
					_meta: {
						"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
		makeTestEnv(),
		noopCtx,
	);

	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toContain("text/event-stream");
	const stream = response.body;
	if (!stream) {
		throw new Error("Expected subscriptions/listen response to include a body stream");
	}

	const reader = stream.getReader();
	const decoder = new TextDecoder();
	const queue: Array<SseNotification> = [];
	let buffer = "";

	function parseBufferedEvents() {
		const chunks = buffer.split(/\r?\n\r?\n/);
		buffer = chunks.pop() ?? "";

		for (const chunk of chunks) {
			for (const line of chunk.split(/\r?\n/)) {
				if (line.startsWith("data: ")) {
					const parsed = sseNotificationSchema.parse(JSON.parse(line.slice("data: ".length)));
					queue.push(parsed);
				}
			}
		}
	}

	let pendingRead: Promise<ReadableStreamReadResult<unknown>> | undefined;

	async function nextMessage(timeoutMs = 150): Promise<SseNotification | null> {
		if (queue.length > 0) {
			return queue.shift() ?? null;
		}

		const deadline = Date.now() + timeoutMs;

		while (queue.length === 0) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) {
				return null;
			}

			pendingRead ??= reader.read();

			let timer: ReturnType<typeof setTimeout> | undefined;
			const result = await Promise.race([
				pendingRead.then((chunk) => {
					pendingRead = undefined;
					return { kind: "chunk" as const, chunk };
				}),
				new Promise<{ kind: "timeout" }>((resolve) => {
					timer = setTimeout(() => resolve({ kind: "timeout" }), remaining);
				}),
			]);
			if (timer !== undefined) {
				clearTimeout(timer);
			}

			if (result.kind === "timeout") {
				return null;
			}

			if (result.chunk.done) {
				return null;
			}

			if (!ArrayBuffer.isView(result.chunk.value)) {
				throw new Error("Expected binary view chunk from SSE stream");
			}

			buffer += decoder.decode(result.chunk.value, { stream: true });
			parseBufferedEvents();
		}

		return queue.shift() ?? null;
	}

	async function close() {
		controller.abort();
		await reader.cancel().catch(() => {});
		await pendingRead?.catch(() => {});
	}

	return { nextMessage, close };
}

async function callTool(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
	return postMcp<ToolCallResult>("tools/call", { name, arguments: args });
}

function textOf(result: ToolCallResult): string {
	return result.content.map((block) => block.text ?? "").join("\n");
}

function noteIdFrom(result: ToolCallResult): string {
	const match = textOf(result).match(
		/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
	);

	expect(match).not.toBeNull();

	return match?.[0] ?? "";
}

function noteFrom(result: ToolCallResult): StoredNote {
	const structured = result.structuredContent as { note?: StoredNote } | undefined;

	expect(structured?.note).toBeDefined();

	return structured?.note ?? ({} as StoredNote);
}

function listFrom(result: ToolCallResult): ListNotesOutput {
	return result.structuredContent as ListNotesOutput;
}

it("lists the four notes tools and list_company_members with tight schemas, structured output and annotations", async () => {
	const { tools } = await postMcp<{ tools: Array<ToolSchema & { name: string }> }>("tools/list");

	expect(tools.map((tool) => tool.name).sort((a, b) => a.localeCompare(b))).toEqual([
		"create_note",
		"delete_note",
		"get_note",
		"list_company_members",
		"list_notes",
	]);

	const byName = new Map(tools.map((tool) => [tool.name, tool]));

	for (const tool of tools) {
		expect(tool.description?.length).toBeGreaterThan(20);
		expect(tool.outputSchema?.type).toBe("object");
	}

	const createSchema = byName.get("create_note")?.inputSchema;
	expect(createSchema?.required).toEqual(expect.arrayContaining(["title", "content", "tag"]));
	expect(createSchema?.properties?.title?.maxLength).toBe(120);
	expect(createSchema?.properties?.content?.maxLength).toBe(4000);
	expect(createSchema?.properties?.tag?.enum).toEqual([
		"account",
		"follow_up",
		"pricing",
		"support",
		"other",
	]);

	const listSchema = byName.get("list_notes")?.inputSchema;
	expect(listSchema?.properties?.sort?.enum).toEqual(["newest", "oldest"]);
	expect(listSchema?.properties?.limit?.maximum).toBe(50);

	expect(byName.get("list_notes")?.outputSchema).toMatchObject({
		type: "object",
		required: ["notes", "total", "hasMore"],
		properties: {
			notes: {
				type: "array",
				items: {
					type: "object",
					required: ["id", "title", "tag", "createdAt"],
				},
			},
			total: { type: "integer" },
			hasMore: { type: "boolean" },
		},
	});
	expect(byName.get("get_note")?.outputSchema).toMatchObject({
		type: "object",
		required: ["note"],
		properties: {
			note: {
				type: "object",
				required: ["id", "title", "content", "tag", "createdAt"],
			},
		},
	});
	expect(byName.get("create_note")?.outputSchema).toMatchObject({
		type: "object",
		required: ["note"],
		properties: {
			note: {
				type: "object",
				required: ["id", "title", "content", "tag", "createdAt"],
			},
		},
	});
	expect(byName.get("delete_note")?.outputSchema).toMatchObject({
		type: "object",
		required: ["id", "title", "deleted"],
		properties: {
			id: { type: "string" },
			title: { type: "string" },
			deleted: { type: "boolean" },
		},
	});

	expect(byName.get("list_notes")?.annotations).toEqual({
		title: "List notes",
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	});
	expect(byName.get("get_note")?.annotations).toEqual({
		title: "Get note",
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	});
	expect(byName.get("create_note")?.annotations).toEqual({
		title: "Create note",
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: false,
	});
	expect(byName.get("delete_note")?.annotations).toEqual({
		title: "Delete note",
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: true,
		openWorldHint: false,
	});
});

it("returns structured content with text summaries through the notes tools", async () => {
	const created = await callTool("create_note", {
		title: "Karachi Foods follow-up",
		content: "Called Ali at Karachi Foods; send the price list on Friday.",
		tag: "follow_up",
	});

	expect(created.isError).not.toBe(true);
	const note = noteFrom(created);
	expect(note).toEqual({
		id: expect.any(String),
		title: "Karachi Foods follow-up",
		content: "Called Ali at Karachi Foods; send the price list on Friday.",
		tag: "follow_up",
		createdAt: expect.any(String),
	});
	expect(note.id).toMatch(/^[0-9a-f-]{36}$/i);
	expect(noteIdFrom(created)).toBe(note.id);
	expect(textOf(created)).toBe(`Created note ${note.id}: Karachi Foods follow-up`);

	const second = await callTool("create_note", {
		title: "London Drugs pricing",
		content: "Ask about volume discount for the next order.",
		tag: "pricing",
	});
	expect(second.isError).not.toBe(true);
	const secondNote = noteFrom(second);

	const listed = await callTool("list_notes", {});
	expect(listed.isError).not.toBe(true);
	const listedOutput = listFrom(listed);
	expect(listedOutput.total).toBe(2);
	expect(listedOutput.hasMore).toBe(false);
	expect(listedOutput.notes).toHaveLength(2);
	expect(listedOutput.notes.map((summary) => summary.id).sort()).toEqual(
		[note.id, secondNote.id].sort(),
	);
	for (const summary of listedOutput.notes) {
		expect(summary).toEqual({
			id: expect.any(String),
			title: expect.any(String),
			tag: expect.any(String),
			createdAt: expect.any(String),
		});
		expect(summary).not.toHaveProperty("content");
	}
	expect(textOf(listed)).toContain(note.id);
	expect(textOf(listed)).toContain("Karachi Foods follow-up");
	expect(textOf(listed)).not.toContain("send the price list on Friday");

	const limited = await callTool("list_notes", { limit: 1 });
	expect(limited.isError).not.toBe(true);
	const limitedOutput = listFrom(limited);
	expect(limitedOutput.notes).toHaveLength(1);
	expect(limitedOutput.total).toBe(2);
	expect(limitedOutput.hasMore).toBe(true);
	expect(textOf(limited)).toContain("Showing 1 of 2 matching notes.");

	const noMatch = await callTool("list_notes", { tag: "support" });
	expect(noMatch.isError).not.toBe(true);
	expect(listFrom(noMatch)).toEqual({ notes: [], total: 0, hasMore: false });
	expect(textOf(noMatch)).toContain('No notes found with tag "support"');

	const filtered = await callTool("list_notes", {
		tag: "follow_up",
		sort: "oldest",
		limit: 1,
	});
	expect(filtered.isError).not.toBe(true);
	const filteredOutput = listFrom(filtered);
	expect(filteredOutput.total).toBe(1);
	expect(filteredOutput.hasMore).toBe(false);
	expect(filteredOutput.notes).toEqual([
		{ id: note.id, title: note.title, tag: note.tag, createdAt: note.createdAt },
	]);
	expect(textOf(filtered)).toContain(note.id);

	const fetched = await callTool("get_note", { id: note.id });
	expect(fetched.isError).not.toBe(true);
	expect(noteFrom(fetched)).toEqual(note);
	expect(textOf(fetched)).toContain("send the price list on Friday");
	expect(textOf(fetched)).toContain("Tag: follow_up");

	const deleted = await callTool("delete_note", { id: note.id });
	expect(deleted.isError).not.toBe(true);
	expect(deleted.structuredContent).toEqual({
		id: note.id,
		title: note.title,
		deleted: true,
	});
	expect(textOf(deleted)).toBe(`Deleted note ${note.id}: Karachi Foods follow-up`);

	const missing = await callTool("get_note", { id: note.id });
	expect(missing.isError).toBe(true);
	expect(missing.structuredContent).toBeUndefined();
	expect(textOf(missing)).toContain(`Note ${note.id} was not found`);

	const deletedSecond = await callTool("delete_note", { id: secondNote.id });
	expect(deletedSecond.isError).not.toBe(true);
	expect(deletedSecond.structuredContent).toEqual({
		id: secondNote.id,
		title: secondNote.title,
		deleted: true,
	});

	const empty = await callTool("list_notes", {});
	expect(empty.isError).not.toBe(true);
	expect(listFrom(empty)).toEqual({ notes: [], total: 0, hasMore: false });
	expect(textOf(empty)).toBe("No notes saved yet.");
});

it("returns clear, recoverable errors for missing notes and invalid inputs", async () => {
	const before = listFrom(await callTool("list_notes", {}));
	const missingId = crypto.randomUUID();

	const missingGet = await callTool("get_note", { id: missingId });
	expect(missingGet.isError).toBe(true);
	expect(missingGet.structuredContent).toBeUndefined();
	expect(textOf(missingGet)).toContain(`Note ${missingId} was not found`);
	expect(textOf(missingGet)).toContain("Call list_notes to find a valid note ID");

	const missingDelete = await callTool("delete_note", { id: missingId });
	expect(missingDelete.isError).toBe(true);
	expect(missingDelete.structuredContent).toBeUndefined();
	expect(textOf(missingDelete)).toContain(`Note ${missingId} was not found`);
	expect(textOf(missingDelete)).toContain("nothing was deleted");
	expect(textOf(missingDelete)).toContain("Call list_notes to see the current note IDs");

	const invalidGetId = await callTool("get_note", { id: "not-a-uuid" });
	expect(invalidGetId.isError).toBe(true);
	expect(invalidGetId.structuredContent).toBeUndefined();
	expect(textOf(invalidGetId)).toContain("id: must be a UUID note ID");
	expect(textOf(invalidGetId)).toContain("Call list_notes to get a valid note ID");

	const invalidDeleteId = await callTool("delete_note", { id: "note-123" });
	expect(invalidDeleteId.isError).toBe(true);
	expect(invalidDeleteId.structuredContent).toBeUndefined();
	expect(textOf(invalidDeleteId)).toContain("id: must be a UUID note ID");

	const missingFields = await callTool("create_note", {});
	expect(missingFields.isError).toBe(true);
	expect(missingFields.structuredContent).toBeUndefined();
	const missingFieldsText = textOf(missingFields);
	expect(missingFieldsText).toContain("title: must be a string of 1 to 120 characters");
	expect(missingFieldsText).toContain("content: must be a string of 1 to 4000 characters");
	expect(missingFieldsText).toContain(
		'tag: must be one of: "account", "follow_up", "pricing", "support", "other"',
	);

	const blankTitle = await callTool("create_note", {
		title: "   ",
		content: "Valid text",
		tag: "other",
	});
	expect(blankTitle.isError).toBe(true);
	expect(textOf(blankTitle)).toContain("title: must contain at least one non-whitespace character");

	const longTitle = await callTool("create_note", {
		title: "x".repeat(121),
		content: "Valid text",
		tag: "other",
	});
	expect(longTitle.isError).toBe(true);
	expect(textOf(longTitle)).toContain(
		"title: must be 120 characters or fewer after trimming spaces",
	);

	const longContent = await callTool("create_note", {
		title: "Valid title",
		content: "x".repeat(4001),
		tag: "other",
	});
	expect(longContent.isError).toBe(true);
	expect(textOf(longContent)).toContain(
		"content: must be 4000 characters or fewer after trimming spaces",
	);

	const invalidTag = await callTool("create_note", {
		title: "Valid title",
		content: "Valid text",
		tag: "urgent",
	});
	expect(invalidTag.isError).toBe(true);
	expect(textOf(invalidTag)).toContain(
		'tag: must be one of: "account", "follow_up", "pricing", "support", "other"',
	);

	const invalidSort = await callTool("list_notes", { sort: "recent" });
	expect(invalidSort.isError).toBe(true);
	expect(invalidSort.structuredContent).toBeUndefined();
	expect(textOf(invalidSort)).toContain('sort: must be "newest" or "oldest"');

	const invalidListTag = await callTool("list_notes", { tag: "important" });
	expect(invalidListTag.isError).toBe(true);
	expect(textOf(invalidListTag)).toContain(
		'tag: must be one of: "account", "follow_up", "pricing", "support", "other"',
	);

	const tooSmallLimit = await callTool("list_notes", { limit: 0 });
	expect(tooSmallLimit.isError).toBe(true);
	expect(textOf(tooSmallLimit)).toContain("limit: must be between 1 and 50");

	const tooLargeLimit = await callTool("list_notes", { limit: 51 });
	expect(tooLargeLimit.isError).toBe(true);
	expect(textOf(tooLargeLimit)).toContain("limit: must be between 1 and 50");

	const fractionalLimit = await callTool("list_notes", { limit: 1.5 });
	expect(fractionalLimit.isError).toBe(true);
	expect(textOf(fractionalLimit)).toContain("limit: must be an integer from 1 to 50");

	for (const unknownFieldCase of [
		{
			name: "create_note",
			arguments: {
				title: "Valid title",
				content: "Valid content",
				tag: "other",
				userId: "spoofed-user",
			},
		},
		{
			name: "get_note",
			arguments: { id: missingId, orgId: "spoofed-org" },
		},
		{
			name: "list_notes",
			arguments: { organizationId: "spoofed-org" },
		},
		{
			name: "delete_note",
			arguments: { id: missingId, role: "admin" },
		},
	]) {
		const unknownFieldResult = await callTool(
			unknownFieldCase.name,
			unknownFieldCase.arguments,
		);
		expect(unknownFieldResult.isError).toBe(true);
		expect(textOf(unknownFieldResult)).toContain("Unrecognized key");
	}

	const after = listFrom(await callTool("list_notes", {}));
	expect(after).toEqual(before);
});

it("advertises listChanged capabilities for resources and prompts without subscribe", async () => {
	const discover = await postMcp<{
		capabilities: {
			resources?: { listChanged?: boolean; subscribe?: boolean };
			prompts?: { listChanged?: boolean };
		};
	}>("server/discover");

	expect(discover.capabilities.resources?.listChanged).toBe(true);
	expect(discover.capabilities.resources?.subscribe).toBeUndefined();
	expect(discover.capabilities.prompts?.listChanged).toBe(true);
});

it("lists and reads notes via the note://{id} resource template and rejects invalid or missing URIs", async () => {
	const { resourceTemplates } = await postMcp<{
		resourceTemplates: Array<{
			name: string;
			uriTemplate: string;
			title?: string;
			description?: string;
			mimeType?: string;
		}>;
	}>("resources/templates/list");

	expect(resourceTemplates).toEqual([
		expect.objectContaining({
			name: "note",
			uriTemplate: "note://{id}",
			title: "Account note",
			mimeType: "text/plain",
		}),
	]);

	const created = await callTool("create_note", {
		title: "Northwind pricing",
		content: "Customer asked for annual billing options.",
		tag: "pricing",
	});
	const note = noteFrom(created);
	const expectedUri = `note://${note.id}`;

	try {
		const listed = await postMcp<{
			resources: Array<{
				uri: string;
				name: string;
				title?: string;
				description?: string;
				mimeType?: string;
			}>;
		}>("resources/list");

		expect(listed.resources).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					uri: expectedUri,
					name: note.title,
					title: note.title,
					mimeType: "text/plain",
				}),
			]),
		);

		const readResult = await postMcp<{
			contents: Array<{ uri: string; mimeType?: string; text?: string }>;
		}>("resources/read", { uri: expectedUri });
		const getNoteResult = await callTool("get_note", { id: note.id });

		expect(readResult.contents).toEqual([
			{
				uri: expectedUri,
				mimeType: "text/plain",
				text: textOf(getNoteResult),
			},
		]);

		const missingId = crypto.randomUUID();
		const missingUri = `note://${missingId}`;
		const missing = await postMcpRaw("resources/read", { uri: missingUri });
		expect(missing.error?.code).toBe(INVALID_PARAMS_CODE);
		expect(missing.error?.message).toBe(`Resource not found: ${missingUri}`);
		expect(missing.error?.data).toMatchObject({ uri: missingUri });

		const invalidUuidUri = "note://not-a-uuid";
		const invalidUuid = await postMcpRaw("resources/read", { uri: invalidUuidUri });
		expect(invalidUuid.error?.code).toBe(INVALID_PARAMS_CODE);
		expect(invalidUuid.error?.message).toBe(`Resource not found: ${invalidUuidUri}`);
		expect(invalidUuid.error?.data).toMatchObject({ uri: invalidUuidUri });

		const trailingSlashUri = `${expectedUri}/`;
		const trailingSlash = await postMcpRaw("resources/read", { uri: trailingSlashUri });
		expect(trailingSlash.error?.code).toBe(INVALID_PARAMS_CODE);
		expect(trailingSlash.error?.message).toBe(`Resource not found: ${trailingSlashUri}`);
		expect(trailingSlash.error?.data).toMatchObject({ uri: trailingSlashUri });
	} finally {
		await callTool("delete_note", { id: note.id });
	}

	const afterDelete = await postMcp<{ resources: Array<{ uri: string }> }>("resources/list");
	expect(afterDelete.resources.find((resource) => resource.uri === expectedUri)).toBeUndefined();
});

it("lists and renders summarize_notes prompt with optional validated tag argument", async () => {
	const { prompts } = await postMcp<{
		prompts: Array<{
			name: string;
			title?: string;
			description?: string;
			arguments?: Array<{ name: string; description?: string; required?: boolean }>;
		}>;
	}>("prompts/list");

	expect(prompts).toEqual([
		expect.objectContaining({
			name: "summarize_notes",
			title: "Summarize notes",
			arguments: [
				expect.objectContaining({
					name: "tag",
					required: false,
				}),
			],
		}),
	]);

	const allNotesPrompt = await postMcp<{
		description?: string;
		messages: Array<{ role: string; content: { type: string; text: string } }>;
	}>("prompts/get", { name: "summarize_notes" });

	expect(allNotesPrompt.messages).toHaveLength(1);
	expect(allNotesPrompt.messages[0]?.role).toBe("user");
	expect(allNotesPrompt.messages[0]?.content.type).toBe("text");
	expect(allNotesPrompt.messages[0]?.content.text).toContain("list_notes");
	expect(allNotesPrompt.messages[0]?.content.text).toContain("get_note");
	expect(allNotesPrompt.messages[0]?.content.text).toContain("note://{id}");

	const taggedPrompt = await postMcp<{
		description?: string;
		messages: Array<{ role: string; content: { type: string; text: string } }>;
	}>("prompts/get", { name: "summarize_notes", arguments: { tag: "pricing" } });

	expect(taggedPrompt.description).toContain("pricing");
	expect(taggedPrompt.messages[0]?.content.text).toContain('tag "pricing"');
	expect(taggedPrompt.messages[0]?.content.text).toContain("note://{id}");

	const invalidTag = await postMcpRaw("prompts/get", {
		name: "summarize_notes",
		arguments: { tag: "urgent" },
	});
	expect(invalidTag.error?.code).toBe(INVALID_PARAMS_CODE);
	expect(invalidTag.error?.message).toContain("Invalid arguments for prompt summarize_notes");

	const unknownPrompt = await postMcpRaw("prompts/get", { name: "does_not_exist" });
	expect(unknownPrompt.error?.code).toBe(INVALID_PARAMS_CODE);
	expect(unknownPrompt.error?.message).toContain("Prompt does_not_exist not found");
});

it("acknowledges subscriptions/listen for resourcesListChanged", async () => {
	const subscription = await openSubscription({ resourcesListChanged: true });

	try {
		const ack = await subscription.nextMessage(1000);
		expect(ack?.method).toBe("notifications/subscriptions/acknowledged");
		expect(ack?.params).toMatchObject({
			notifications: { resourcesListChanged: true },
			_meta: { "io.modelcontextprotocol/subscriptionId": "sub-test-1" },
		});
	} finally {
		await subscription.close();
	}
});

// Expected failure under the Cloudflare Workers runtime (workerd) with
// agents@0.38.1 + @modelcontextprotocol/server@2.6.0:
//
// `agents/mcp/server` locks out a custom `bus`, so `handler.notify.resourcesChanged()`
// publishes synchronously through `InMemoryServerEventBus` to `listenRouter`,
// which calls `controller.enqueue(...)` on the `ReadableStream` owned by the
// earlier `subscriptions/listen` request. `workerd` forbids cross-request stream
// access with:
//   "Cannot perform I/O on behalf of a different request."
//
// Marked `it.skip` because Vitest still exits 1 on the unhandled `workerd`
// rejection even under `it.fails`. Re-enable once a future SDK or runtime
// release makes cross-request delivery work without a custom SSE implementation
// or Durable Object.
it.skip("emits notifications/resources/list_changed only after successful create_note and delete_note", async () => {
	const subscription = await openSubscription({ resourcesListChanged: true });
	let createdId: string | undefined;

	try {
		const ack = await subscription.nextMessage(1000);
		expect(ack?.method).toBe("notifications/subscriptions/acknowledged");
		expect(ack?.params).toMatchObject({
			notifications: { resourcesListChanged: true },
			_meta: { "io.modelcontextprotocol/subscriptionId": "sub-test-1" },
		});

		const created = await callTool("create_note", {
			title: "Subscription check",
			content: "Verify list_changed fires on create and delete.",
			tag: "account",
		});
		expect(created.isError).not.toBe(true);
		createdId = noteFrom(created).id;

		const createNotice = await subscription.nextMessage(1000);
		expect(createNotice?.method).toBe("notifications/resources/list_changed");
		expect(createNotice?.params).toMatchObject({
			_meta: { "io.modelcontextprotocol/subscriptionId": "sub-test-1" },
		});

		const missingDelete = await callTool("delete_note", { id: crypto.randomUUID() });
		expect(missingDelete.isError).toBe(true);

		const spuriousNotice = await subscription.nextMessage(150);
		expect(spuriousNotice).toBeNull();

		const deleted = await callTool("delete_note", { id: createdId });
		expect(deleted.isError).not.toBe(true);
		createdId = undefined;

		const deleteNotice = await subscription.nextMessage(1000);
		expect(deleteNotice?.method).toBe("notifications/resources/list_changed");
		expect(deleteNotice?.params).toMatchObject({
			_meta: { "io.modelcontextprotocol/subscriptionId": "sub-test-1" },
		});
	} finally {
		if (createdId) {
			await callTool("delete_note", { id: createdId });
		}
		await subscription.close();
	}
});
