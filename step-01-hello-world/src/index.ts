import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const server = new McpServer({
  name: "learn-mcp-step-01",
  version: "1.0.0",
});

server.registerTool(
  "greet",
  {
    description: "Greet a person by name",
    inputSchema: {
      name: z.string().min(1).describe("Name of the person"),
    },
  },
  async ({ name }) => ({
    content: [
      {
        type: "text",
        text: `Hello, ${name}! Welcome to MCP.`,
      },
    ],
  }),
);

server.registerTool(
  "get_time",
  {
    description: "Get the current time in a specified timezone",
    inputSchema: {
      timezone: z
        .string()
        .optional()
        .describe("IANA timezone, for example Asia/Karachi"),
    },
  },
  async ({ timezone }) => {
    const selectedTimezone = timezone || "UTC";

    try {
      const time = new Intl.DateTimeFormat("en-US", {
        dateStyle: "full",
        timeStyle: "long",
        timeZone: selectedTimezone,
      }).format(new Date());

      return {
        content: [{ type: "text", text: time }],
      };
    } catch {
      return {
        content: [
          {
            type: "text",
            text: `Invalid timezone: ${selectedTimezone}`,
          },
        ],
        isError: true,
      };
    }
  },
);

export default {
	fetch: createMcpHandler(() => server, { route: "/mcp" }),
} satisfies ExportedHandler;