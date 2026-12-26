import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Notes live in Workers KV because Cloudflare may serve each request from a
// different Worker copy; module-level memory would not be shared between them.
const NOTE_PREFIX = "note:";

const noteTagSchema = z
	.enum(["account", "follow_up", "pricing", "support", "other"], {
		error: 'must be one of: "account", "follow_up", "pricing", "support", "other".',
	})
	.describe("Category that best describes the note");

const noteIdSchema = z
	.uuid({
		error: "must be a UUID note ID. Call list_notes to get a valid note ID.",
	})
	.describe("The unique note ID returned by create_note or list_notes");

const createNoteInput = z.object({
	title: z
		.string({
			error: "must be a string of 1 to 120 characters and is required.",
		})
		.trim()
		.min(1, "must contain at least one non-whitespace character.")
		.max(120, "must be 120 characters or fewer after trimming spaces.")
		.describe("Short title for the note, up to 120 characters"),
	content: z
		.string({
			error: "must be a string of 1 to 4000 characters and is required.",
		})
		.trim()
		.min(1, "must contain at least one non-whitespace character.")
		.max(4000, "must be 4000 characters or fewer after trimming spaces.")
		.describe("Full note text, up to 4000 characters"),
	tag: noteTagSchema,
});

const getNoteInput = z.object({
	id: noteIdSchema,
});

const listNotesInput = z.object({
	tag: noteTagSchema
		.optional()
		.describe("Optional category to filter notes by; omit to list every category"),
	sort: z
		.enum(["newest", "oldest"], {
			error: 'must be "newest" or "oldest"; omit it to use the default "newest".',
		})
		.default("newest")
		.describe("Order results by creation time: newest first or oldest first"),
	limit: z
		.number({
			error: "must be an integer from 1 to 50; omit it to use the default 20.",
		})
		.int("must be an integer from 1 to 50.")
		.min(1, "must be between 1 and 50.")
		.max(50, "must be between 1 and 50.")
		.default(20)
		.describe("Maximum number of note summaries to return (1 to 50)"),
});

const deleteNoteInput = z.object({
	id: noteIdSchema,
});

const storedNoteSchema = z.object({
	id: noteIdSchema,
	title: z.string(),
	content: z.string(),
	tag: noteTagSchema,
	createdAt: z.string(),
});

const noteSummarySchema = z.object({
	id: noteIdSchema,
	title: z.string(),
	tag: noteTagSchema,
	createdAt: z.string(),
});

const listNotesOutput = z.object({
	notes: z.array(noteSummarySchema),
	total: z.number().int(),
	hasMore: z.boolean(),
});

const getNoteOutput = z.object({
	note: storedNoteSchema,
});

const createNoteOutput = z.object({
	note: storedNoteSchema,
});

const deleteNoteOutput = z.object({
	id: noteIdSchema,
	title: z.string(),
	deleted: z.literal(true),
});

type Note = z.infer<typeof storedNoteSchema>;

function noteKey(id: string): string {
	return `${NOTE_PREFIX}${id}`;
}

// Tool errors stay in the result with isError so the model can read the
// message and change its next call instead of seeing an opaque failure.
function toolError(text: string) {
	return {
		content: [{ type: "text" as const, text }],
		isError: true,
	};
}

async function readNote(id: string): Promise<Note | null> {
	const stored = await env.NOTES.get(noteKey(id), "json");
	const parsed = storedNoteSchema.safeParse(stored);

	return parsed.success ? parsed.data : null;
}

async function readAllNotes(): Promise<Note[]> {
	const { keys } = await env.NOTES.list({ prefix: NOTE_PREFIX });
	const notes = await Promise.all(keys.map(({ name }) => readNote(name.slice(NOTE_PREFIX.length))));

	return notes.filter((note): note is Note => note !== null);
}

function createServer() {
	const server = new McpServer({
		name: "learn-mcp-step-02",
		version: "1.0.0",
	});

	server.registerTool(
		"list_notes",
		{
			description:
				"List account notes as short summaries with their IDs, titles, tags and creation times. Use this to browse saved notes or find the ID needed by get_note or delete_note. Returns summaries only, not full note text, newest first by default.",
			inputSchema: listNotesInput,
			outputSchema: listNotesOutput,
			annotations: {
				title: "List notes",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ tag, sort, limit }) => {
			let notes = await readAllNotes();

			if (tag) {
				notes = notes.filter((note) => note.tag === tag);
			}

			notes.sort((left, right) =>
				sort === "newest"
					? right.createdAt.localeCompare(left.createdAt)
					: left.createdAt.localeCompare(right.createdAt),
			);

			const total = notes.length;
			const selected = notes.slice(0, limit);
			const summaries = selected.map(({ id, title, tag: noteTag, createdAt }) => ({
				id,
				title,
				tag: noteTag,
				createdAt,
			}));
			const structuredContent = {
				notes: summaries,
				total,
				hasMore: total > selected.length,
			};

			if (selected.length === 0) {
				return {
					content: [
						{
							type: "text",
							text: tag ? `No notes found with tag "${tag}".` : "No notes saved yet.",
						},
					],
					structuredContent,
				};
			}

			const lines = summaries.map(
				(note) => `- ${note.id} | ${note.title} | tag: ${note.tag} | created: ${note.createdAt}`,
			);
			const more =
				total > selected.length ? `\nShowing ${selected.length} of ${total} matching notes.` : "";

			return {
				content: [
					{
						type: "text",
						text: `Notes (${total} matching):\n${lines.join("\n")}${more}`,
					},
				],
				structuredContent,
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			description:
				"Get the full contents of one saved note by ID, including its title, text, tag and creation time. Use this after list_notes when the user needs to read a note in full; list_notes returns only summaries.",
			inputSchema: getNoteInput,
			outputSchema: getNoteOutput,
			annotations: {
				title: "Get note",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const note = await readNote(id);

			if (!note) {
				return toolError(
					`Note ${id} was not found. It may have been deleted or the ID may be wrong. Call list_notes to find a valid note ID, or create_note to add a new note.`,
				);
			}

			return {
				content: [
					{
						type: "text",
						text: `Note ${note.id}\nTitle: ${note.title}\nTag: ${note.tag}\nCreated: ${note.createdAt}\n\n${note.content}`,
					},
				],
				structuredContent: { note },
			};
		},
	);

	server.registerTool(
		"create_note",
		{
			description:
				"Create and save a new account note with a title, full text and category tag. Use this when the user wants to record a new customer or sales note. Returns the saved note including its new ID.",
			inputSchema: createNoteInput,
			outputSchema: createNoteOutput,
			annotations: {
				title: "Create note",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ title, content, tag }) => {
			const note: Note = {
				id: crypto.randomUUID(),
				title,
				content,
				tag,
				createdAt: new Date().toISOString(),
			};

			await env.NOTES.put(noteKey(note.id), JSON.stringify(note));

			return {
				content: [{ type: "text", text: `Created note ${note.id}: ${note.title}` }],
				structuredContent: { note },
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			description:
				"Delete one saved note permanently by its ID. Use this only when the user wants to remove a specific note; use list_notes when the note ID is unknown.",
			inputSchema: deleteNoteInput,
			outputSchema: deleteNoteOutput,
			annotations: {
				title: "Delete note",
				readOnlyHint: false,
				destructiveHint: true,
				// Deleting the same ID again leaves the store in the same state,
				// even though the second call reports that the note is missing.
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const note = await readNote(id);

			if (!note) {
				return toolError(
					`Note ${id} was not found, so nothing was deleted. It may already be deleted or the ID may be wrong. Call list_notes to see the current note IDs.`,
				);
			}

			await env.NOTES.delete(noteKey(id));

			return {
				content: [{ type: "text", text: `Deleted note ${id}: ${note.title}` }],
				structuredContent: { id, title: note.title, deleted: true },
			};
		},
	);

	return server;
}

export default {
	fetch: createMcpHandler(() => createServer(), { route: "/mcp" }),
} satisfies ExportedHandler;
