import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import {
	createFetchClientMetadataResource,
	fetchClientMetadataResource,
	getMcpInspectorCimdUrl,
} from "../src/cimd-fetch.ts";

const CLIENT_METADATA_URL = "https://client.example.com/oauth/client.json";
const MAX_BYTES = 5 * 1024;

function mockFetch(impl: typeof fetch) {
	return vi.spyOn(globalThis, "fetch").mockImplementation(impl);
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("fetchClientMetadataResource", () => {
	it("accepts HTTPS URLs and forces redirect: manual", async () => {
		const payload = JSON.stringify({ client_id: CLIENT_METADATA_URL, client_name: "Example" });
		const spy = mockFetch(async (_input, init) => {
			expect(init?.redirect).toBe("manual");
			return new Response(payload, {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		const response = await fetchClientMetadataResource(CLIENT_METADATA_URL, {
			redirect: "follow",
		});

		expect(spy).toHaveBeenCalledOnce();
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(payload);
	});

	it("accepts HTTPS URL objects and Request inputs", async () => {
		mockFetch(async () => new Response("{}", { status: 200 }));

		const fromUrl = await fetchClientMetadataResource(new URL(CLIENT_METADATA_URL));
		expect(fromUrl.status).toBe(200);

		const fromRequest = await fetchClientMetadataResource(new Request(CLIENT_METADATA_URL));
		expect(fromRequest.status).toBe(200);
	});

	it.each([
		["HTTP", "http://client.example.com/oauth/client.json"],
		["non-HTTPS protocol (ftp)", "ftp://client.example.com/oauth/client.json"],
		["non-HTTPS protocol (file)", "file:///etc/passwd"],
		["malformed URL", "not-a-valid-url"],
		["username credential", "https://user@client.example.com/oauth/client.json"],
		["username and password credentials", "https://user:pass@client.example.com/oauth/client.json"],
		["password-only credential", "https://:pass@client.example.com/oauth/client.json"],
	])("rejects %s before calling fetch", async (_label, badUrl) => {
		const spy = mockFetch(async () => new Response("{}", { status: 200 }));

		await expect(fetchClientMetadataResource(badUrl)).rejects.toThrow(TypeError);
		expect(spy).not.toHaveBeenCalled();
	});

	it.each([301, 302, 303, 307, 308])("rejects HTTP %i redirect responses", async (status) => {
		let cancelled = false;
		const body = new ReadableStream({
			cancel() {
				cancelled = true;
			},
		});
		mockFetch(
			async () =>
				new Response(body, {
					status,
					headers: { Location: "https://other.example.com/client.json" },
				}),
		);

		await expect(fetchClientMetadataResource(CLIENT_METADATA_URL)).rejects.toThrow(
			`refused redirect status ${status}`,
		);
		expect(cancelled).toBe(true);
	});

	it("rejects responses with redirected === true even when status is 200", async () => {
		let cancelled = false;
		const stream = new ReadableStream({
			cancel() {
				cancelled = true;
			},
		});
		const fakeResponse = new Response(stream, {
			status: 200,
			statusText: "OK",
		});
		Object.defineProperty(fakeResponse, "redirected", { value: true });
		mockFetch(async () => fakeResponse);

		await expect(fetchClientMetadataResource(CLIENT_METADATA_URL)).rejects.toThrow(
			"refused a redirected response",
		);
		expect(cancelled).toBe(true);
	});

	it("passes HTTP 304 Not Modified responses through unchanged", async () => {
		const original = new Response(null, {
			status: 304,
			headers: {
				ETag: '"abc-123"',
				"Cache-Control": "max-age=300",
			},
		});
		mockFetch(async () => original);

		const response = await fetchClientMetadataResource(CLIENT_METADATA_URL, {
			headers: { "If-None-Match": '"abc-123"' },
		});

		expect(response).toBe(original);
		expect(response.status).toBe(304);
		expect(response.headers.get("etag")).toBe('"abc-123"');
	});

	it("preserves conditional request headers from init and Request inputs", async () => {
		const seenHeaders: Array<Headers> = [];
		mockFetch(async (_input, init) => {
			seenHeaders.push(new Headers(init?.headers));
			return new Response(null, { status: 304 });
		});

		await fetchClientMetadataResource(CLIENT_METADATA_URL, {
			headers: {
				Accept: "application/json",
				"If-None-Match": '"etag-1"',
				"If-Modified-Since": "Wed, 21 Oct 2015 07:28:00 GMT",
			},
		});

		const requestInput = new Request(CLIENT_METADATA_URL, {
			headers: {
				"If-None-Match": '"etag-from-request"',
				"If-Modified-Since": "Thu, 22 Oct 2015 08:00:00 GMT",
			},
		});
		await fetchClientMetadataResource(requestInput);

		expect(seenHeaders[0]?.get("accept")).toBe("application/json");
		expect(seenHeaders[0]?.get("if-none-match")).toBe('"etag-1"');
		expect(seenHeaders[0]?.get("if-modified-since")).toBe("Wed, 21 Oct 2015 07:28:00 GMT");

		expect(seenHeaders[1]?.get("if-none-match")).toBe('"etag-from-request"');
		expect(seenHeaders[1]?.get("if-modified-since")).toBe("Thu, 22 Oct 2015 08:00:00 GMT");
	});

	it("times out after 5 seconds", async () => {
		vi.useFakeTimers();
		mockFetch(
			async (_input, init) =>
				new Promise<Response>((_resolve, reject) => {
					const signal = init?.signal;
					signal?.addEventListener(
						"abort",
						() => {
							reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
						},
						{ once: true },
					);
				}),
		);

		const promise = fetchClientMetadataResource(CLIENT_METADATA_URL);
		const assertion = expect(promise).rejects.toThrow("timed out after 5000ms");

		await vi.advanceTimersByTimeAsync(5000);
		await assertion;
	});

	it("respects an already-aborted caller signal without calling fetch", async () => {
		const controller = new AbortController();
		controller.abort(new DOMException("Caller cancelled early", "AbortError"));
		const spy = mockFetch(async () => new Response("{}", { status: 200 }));

		await expect(
			fetchClientMetadataResource(CLIENT_METADATA_URL, { signal: controller.signal }),
		).rejects.toThrow("Caller cancelled early");
		expect(spy).not.toHaveBeenCalled();
	});

	it("respects a caller abort that fires before the 5-second timeout", async () => {
		vi.useFakeTimers();
		const controller = new AbortController();
		mockFetch(
			async (_input, init) =>
				new Promise<Response>((_resolve, reject) => {
					const signal = init?.signal;
					signal?.addEventListener(
						"abort",
						() => {
							reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
						},
						{ once: true },
					);
				}),
		);

		const promise = fetchClientMetadataResource(CLIENT_METADATA_URL, {
			signal: controller.signal,
		});
		const assertion = expect(promise).rejects.toThrow("Cancelled by caller");

		await vi.advanceTimersByTimeAsync(1000);
		controller.abort(new DOMException("Cancelled by caller", "AbortError"));
		await assertion;
	});

	it("accepts a 200 response whose body is exactly 5 KB", async () => {
		const exactPayload = "a".repeat(MAX_BYTES);
		mockFetch(
			async () =>
				new Response(exactPayload, {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);

		const response = await fetchClientMetadataResource(CLIENT_METADATA_URL);
		expect(response.status).toBe(200);
		expect((await response.arrayBuffer()).byteLength).toBe(MAX_BYTES);
	});

	it("rejects a 200 response with Content-Length over 5 KB without reading the body", async () => {
		let readCalled = false;
		let cancelled = false;
		const stream = new ReadableStream<Uint8Array>(
			{
				pull() {
					readCalled = true;
				},
				cancel() {
					cancelled = true;
				},
			},
			new CountQueuingStrategy({ highWaterMark: 0 }),
		);
		const getReaderSpy = vi.spyOn(stream, "getReader");
		mockFetch(
			async () =>
				new Response(stream, {
					status: 200,
					headers: { "Content-Length": String(MAX_BYTES + 1) },
				}),
		);

		await expect(fetchClientMetadataResource(CLIENT_METADATA_URL)).rejects.toThrow(
			`exceeded maximum size of ${MAX_BYTES} bytes`,
		);
		expect(getReaderSpy).not.toHaveBeenCalled();
		expect(readCalled).toBe(false);
		expect(cancelled).toBe(true);
	});

	it("rejects a streamed 200 response once it exceeds 5 KB without buffering the rest", async () => {
		let pulledChunks = 0;
		let cancelled = false;
		const chunk = new Uint8Array(2 * 1024);
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulledChunks += 1;
				if (pulledChunks <= 10) {
					controller.enqueue(chunk);
				} else {
					controller.close();
				}
			},
			cancel() {
				cancelled = true;
			},
		});
		mockFetch(
			async () =>
				new Response(stream, {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);

		await expect(fetchClientMetadataResource(CLIENT_METADATA_URL)).rejects.toThrow(
			`exceeded maximum size of ${MAX_BYTES} bytes`,
		);
		expect(cancelled).toBe(true);
		expect(pulledChunks).toBeLessThan(10);
	});

	it("returns the exact MCP Inspector metadata locally for GET and HEAD without calling fetch", async () => {
		const metadataSchema = z.strictObject({
			client_id: z.string(),
			client_name: z.string(),
			redirect_uris: z.array(z.string()),
			grant_types: z.array(z.string()),
			response_types: z.array(z.string()),
			token_endpoint_auth_method: z.string(),
			application_type: z.string(),
		});

		for (const workerOrigin of [
			"https://current-worker.example.workers.dev",
			"https://alternate-worker.example.workers.dev",
		]) {
			const spy = mockFetch(async () => {
				throw new Error("network fetch must not be called for exact MCP Inspector CIMD URL");
			});
			const fetchForOrigin = createFetchClientMetadataResource(workerOrigin);
			const expectedUrl = getMcpInspectorCimdUrl(workerOrigin);

			for (const input of [expectedUrl, new URL(expectedUrl), new Request(expectedUrl)]) {
				const res = await fetchForOrigin(input, {
					headers: {
						Accept: "application/json",
						"If-None-Match": '"stale-etag"',
						"If-Modified-Since": "Wed, 21 Oct 2015 07:28:00 GMT",
					},
				});
				expect(res.status).toBe(200);
				expect(res.redirected).toBe(false);
				expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
				expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
				expect(res.headers.get("x-content-type-options")).toBe("nosniff");

				const text = await res.text();
				const byteLength = new TextEncoder().encode(text).byteLength;
				expect(byteLength).toBeGreaterThan(0);
				expect(byteLength).toBeLessThanOrEqual(MAX_BYTES);
				expect(res.headers.get("content-length")).toBe(String(byteLength));
				expect(metadataSchema.parse(JSON.parse(text))).toEqual({
					client_id: expectedUrl,
					client_name: "MCP Inspector",
					redirect_uris: ["http://127.0.0.1:6274/oauth/callback"],
					grant_types: ["authorization_code", "refresh_token"],
					response_types: ["code"],
					token_endpoint_auth_method: "none",
					application_type: "native",
				});
			}

			const headRes = await fetchForOrigin(expectedUrl, { method: "HEAD" });
			expect(headRes.status).toBe(200);
			expect(headRes.redirected).toBe(false);
			expect(headRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
			expect(headRes.headers.get("cache-control")).toBe("public, max-age=3600");
			expect(headRes.headers.get("x-content-type-options")).toBe("nosniff");
			expect(await headRes.text()).toBe("");
			expect(spy).not.toHaveBeenCalled();
			spy.mockRestore();
		}
	});

	it("still honors a pre-aborted AbortSignal for the exact MCP Inspector metadata URL", async () => {
		const spy = mockFetch(async () => new Response("{}", { status: 200 }));
		const controller = new AbortController();
		controller.abort(new Error("caller cancelled"));
		const workerOrigin = "https://alternate-worker.example.workers.dev";
		const fetchForOrigin = createFetchClientMetadataResource(workerOrigin);

		await expect(
			fetchForOrigin(getMcpInspectorCimdUrl(workerOrigin), { signal: controller.signal }),
		).rejects.toThrow("caller cancelled");
		expect(spy).not.toHaveBeenCalled();
	});

	it("rejects the non-HTTPS HTTP variant of the MCP Inspector URL before calling fetch", async () => {
		const spy = mockFetch(async () => new Response("{}", { status: 200 }));
		await expect(
			fetchClientMetadataResource(
				"http://alternate-worker.example.workers.dev/oauth/mcp-inspector-client.json",
			),
		).rejects.toThrow(TypeError);
		expect(spy).not.toHaveBeenCalled();
	});

	it.each([
		[
			"query string",
			"https://alternate-worker.example.workers.dev/oauth/mcp-inspector-client.json?foo=1",
		],
		[
			"empty query string",
			"https://alternate-worker.example.workers.dev/oauth/mcp-inspector-client.json?",
		],
		[
			"fragment",
			"https://alternate-worker.example.workers.dev/oauth/mcp-inspector-client.json#frag",
		],
		[
			"trailing slash",
			"https://alternate-worker.example.workers.dev/oauth/mcp-inspector-client.json/",
		],
		[
			"dot segment",
			"https://alternate-worker.example.workers.dev/oauth/../oauth/mcp-inspector-client.json",
		],
		[
			"explicit default port",
			"https://alternate-worker.example.workers.dev:443/oauth/mcp-inspector-client.json",
		],
		[
			"different path on same host",
			"https://alternate-worker.example.workers.dev/oauth/other-client.json",
		],
		[
			"different host",
			"https://other-worker.example.workers.dev/oauth/mcp-inspector-client.json",
		],
		["external URL", "https://chatgpt.com/oauth/client.json"],
	])("does not intercept %s and continues to use fetch with redirect: manual", async (_label, url) => {
		const spy = mockFetch(async (_input, init) => {
			expect(init?.redirect).toBe("manual");
			return new Response("external", {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		const res = await fetchClientMetadataResource(url);
		expect(spy).toHaveBeenCalledOnce();
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("external");
	});
});
