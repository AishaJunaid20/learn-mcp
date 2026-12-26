import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Deliberately bad teaching example for Step 02, Instruction 6.
// This file is outside src/ and is never imported by the Worker entrypoint,
// so this tool is not registered by the production MCP server.
export function registerBadNotesTool(server: McpServer) {
	server.registerTool(
		"manage_notes",
		{
			// Deliberately no description, output schema or annotations.
			// The loose schema accepts almost any argument shape and format.
			inputSchema: z.object({
				id: z.string().optional(),
				data: z.unknown().optional(),
			}),
		},
		async ({ id, data }) => ({
			content: [{ type: "text", text: JSON.stringify({ id, data }) }],
		}),
	);
}
