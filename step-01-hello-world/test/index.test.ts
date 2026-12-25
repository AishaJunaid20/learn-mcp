
import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

it("responds to an MCP initialize request", async () => {
	const response = await exports.default.fetch(
		"https://example.com/mcp",
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Accept": "application/json, text/event-stream",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: {
					protocolVersion: "2025-03-26",
					capabilities: {},
					clientInfo: {
						name: "test-client",
						version: "1.0.0",
					},
				},
			}),
		},
	);

	expect(response.status).toBe(200);
});
