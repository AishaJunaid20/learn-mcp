import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

const MCP_URL = "https://example.com/mcp";
const PROTOCOL_VERSION = "2026-07-28";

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

async function postMcp<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
	const requestHeaders: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};

	if (typeof params.name === "string") {
		requestHeaders["Mcp-Name"] = params.name;
	}

	const response = await exports.default.fetch(MCP_URL, {
		method: "POST",
		headers: requestHeaders,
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
	});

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

	const message = JSON.parse(rawMessage ?? "") as {
		result?: T;
		error?: { code: number; message: string };
	};

	expect(message.error).toBeUndefined();

	if (message.result === undefined) {
		throw new Error("MCP response did not include a result");
	}

	return message.result;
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

it("lists the four notes tools with tight schemas, structured output and annotations", async () => {
	const { tools } = await postMcp<{ tools: Array<ToolSchema & { name: string }> }>("tools/list");

	expect(tools.map((tool) => tool.name).sort()).toEqual([
		"create_note",
		"delete_note",
		"get_note",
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

	const after = listFrom(await callTool("list_notes", {}));
	expect(after).toEqual(before);
});
