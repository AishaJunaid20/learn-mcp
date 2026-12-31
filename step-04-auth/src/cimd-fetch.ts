import type { CimdOptions } from "@better-auth/cimd";

export type ClientMetadataResourceFetch = CimdOptions["fetchClientMetadataResource"];

export const MCP_INSPECTOR_CIMD_PATH = "/oauth/mcp-inspector-client.json";

export function getMcpInspectorCimdUrl(workerOrigin: string): string {
	const origin = new URL(workerOrigin);
	if (origin.protocol !== "http:" && origin.protocol !== "https:") {
		throw new TypeError(`Worker origin must use HTTP or HTTPS (received "${origin.protocol}").`);
	}
	if (origin.username !== "" || origin.password !== "") {
		throw new TypeError("Worker origin must not contain credentials.");
	}
	return `${origin.origin}${MCP_INSPECTOR_CIMD_PATH}`;
}

export function createMcpInspectorMetadataResponse(workerOrigin: string, method = "GET"): Response {
	const body = JSON.stringify({
		client_id: getMcpInspectorCimdUrl(workerOrigin),
		client_name: "MCP Inspector",
		redirect_uris: ["http://127.0.0.1:6274/oauth/callback"],
		grant_types: ["authorization_code", "refresh_token"],
		response_types: ["code"],
		token_endpoint_auth_method: "none",
		application_type: "native",
	});
	const byteLength = String(new TextEncoder().encode(body).byteLength);
	const headers = new Headers({
		"Content-Type": "application/json; charset=utf-8",
		"Content-Length": byteLength,
		"Cache-Control": "public, max-age=3600",
		"X-Content-Type-Options": "nosniff",
	});

	if (method === "HEAD") {
		return new Response(null, { status: 200, headers });
	}

	return new Response(body, { status: 200, headers });
}

const METADATA_FETCH_TIMEOUT_MS = 5000;
const MAX_METADATA_RESPONSE_BYTES = 5 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isRequestObject(input: RequestInfo | URL): input is Request {
	return typeof input === "object" && input !== null && "url" in input && "headers" in input;
}

function rawMetadataUrl(input: RequestInfo | URL): string {
	return typeof input === "string" ? input : "href" in input ? input.href : input.url;
}

function parseMetadataUrl(raw: string): URL {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new TypeError("CIMD metadata URL is malformed.");
	}

	if (url.protocol !== "https:") {
		throw new TypeError(`CIMD metadata URL must use HTTPS (received "${url.protocol}").`);
	}

	if (url.username !== "" || url.password !== "") {
		throw new TypeError("CIMD metadata URL must not contain credentials.");
	}

	return url;
}

function buildRequestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
	const headers = new Headers(isRequestObject(input) ? input.headers : undefined);

	if (init?.headers) {
		for (const [name, value] of new Headers(init.headers).entries()) {
			headers.set(name, value);
		}
	}

	return headers;
}

async function readBoundedResponse(response: Response): Promise<Response> {
	const contentLength = response.headers.get("content-length");
	if (contentLength !== null) {
		const declaredBytes = Number.parseInt(contentLength, 10);
		if (Number.isFinite(declaredBytes) && declaredBytes > MAX_METADATA_RESPONSE_BYTES) {
			await response.body?.cancel().catch(() => {});
			throw new Error(
				`CIMD metadata response exceeded maximum size of ${MAX_METADATA_RESPONSE_BYTES} bytes.`,
			);
		}
	}

	if (!response.body) {
		return response;
	}

	const reader = response.body.getReader();
	const chunks: Array<Uint8Array> = [];
	let totalBytes = 0;

	try {
		while (true) {
			const readResult = await reader.read();
			if (readResult.done) {
				break;
			}

			const value: unknown = readResult.value;
			if (!ArrayBuffer.isView(value)) {
				await reader.cancel().catch(() => {});
				throw new TypeError("Expected binary chunk from CIMD metadata response stream.");
			}

			const chunk = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
			totalBytes += chunk.byteLength;
			if (totalBytes > MAX_METADATA_RESPONSE_BYTES) {
				await reader.cancel().catch(() => {});
				throw new Error(
					`CIMD metadata response exceeded maximum size of ${MAX_METADATA_RESPONSE_BYTES} bytes.`,
				);
			}

			chunks.push(chunk);
		}
	} finally {
		reader.releaseLock();
	}

	const body = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.byteLength;
	}

	const headers = new Headers(response.headers);
	// Body bytes are already decoded by the Fetch stream, so drop any upstream encoding header.
	headers.delete("content-encoding");
	headers.set("content-length", String(totalBytes));

	return new Response(body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function abortErrorFrom(signal: AbortSignal): Error {
	if (signal.reason instanceof Error) {
		return signal.reason;
	}

	return new DOMException("The request was aborted.", "AbortError");
}

/**
 * Workers-compatible `fetchClientMetadataResource` implementation for `@better-auth/cimd`.
 *
 * Residual Workers limitation: Cloudflare Workers' global `fetch()` does not expose
 * resolve-once DNS lookup, post-resolution RFC 6890 special-use IP rejection, or
 * IP-pinned TLS connections. Unlike `@better-auth/cimd/node`, this function does NOT
 * provide DNS-pinned transport security or full DNS-rebinding/SSRF protection.
 */
export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
	const raw = rawMetadataUrl(input);
	const url = parseMetadataUrl(raw);
	const headers = buildRequestHeaders(input, init);
	const requestInput = isRequestObject(input) ? input : undefined;
	const method = init?.method ?? requestInput?.method ?? "GET";
	const callerSignal = init?.signal ?? requestInput?.signal;

	if (callerSignal?.aborted) {
		throw abortErrorFrom(callerSignal);
	}

	const controller = new AbortController();
	let timedOut = false;

	const onCallerAbort = () => {
		controller.abort(callerSignal?.reason);
	};
	callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

	const timeoutId = setTimeout(() => {
		timedOut = true;
		controller.abort(
			new Error(`CIMD metadata fetch timed out after ${METADATA_FETCH_TIMEOUT_MS}ms.`),
		);
	}, METADATA_FETCH_TIMEOUT_MS);

	try {
		const response = await fetch(url.href, {
			...init,
			method,
			headers,
			redirect: "manual",
			signal: controller.signal,
		});

		if (response.redirected || REDIRECT_STATUSES.has(response.status)) {
			await response.body?.cancel().catch(() => {});
			throw new Error(
				response.redirected
					? "CIMD metadata fetch refused a redirected response."
					: `CIMD metadata fetch refused redirect status ${response.status}.`,
			);
		}

		if (response.status === 304) {
			return response;
		}

		if (response.status === 200) {
			return await readBoundedResponse(response);
		}

		return response;
	} catch (error) {
		if (timedOut) {
			throw new Error(`CIMD metadata fetch timed out after ${METADATA_FETCH_TIMEOUT_MS}ms.`, {
				cause: error,
			});
		}

		if (callerSignal?.aborted) {
			throw abortErrorFrom(callerSignal);
		}

		throw error;
	} finally {
		clearTimeout(timeoutId);
		callerSignal?.removeEventListener("abort", onCallerAbort);
	}
};

export function createFetchClientMetadataResource(
	workerOrigin: string,
): ClientMetadataResourceFetch {
	const inspectorUrl = getMcpInspectorCimdUrl(workerOrigin);

	return async (input, init) => {
		const raw = rawMetadataUrl(input);
		const requestInput = isRequestObject(input) ? input : undefined;
		const method = init?.method ?? requestInput?.method ?? "GET";
		const callerSignal = init?.signal ?? requestInput?.signal;

		if (callerSignal?.aborted) {
			throw abortErrorFrom(callerSignal);
		}

		if (
			(method === "GET" || method === "HEAD") &&
			raw === inspectorUrl
		) {
			return createMcpInspectorMetadataResponse(workerOrigin, method);
		}

		return fetchClientMetadataResource(input, init);
	};
}
