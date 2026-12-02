import { isRecord } from "../bib-data";
import { ZoteroLibraryService } from "./library-service";

export interface JsonRpcRequest {
	jsonrpc: "2.0";
	id?: string | number | null;
	method: string;
	params?: unknown;
}

export interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: unknown;
	error?: {
		code: number;
		message: string;
		data?: unknown;
	};
}

interface McpToolDefinition {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

interface McpResourceDefinition {
	uri: string;
	name: string;
	description: string;
	mimeType: string;
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-06-18", "2025-03-26", "2024-11-05"]);
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

const TOOLS: McpToolDefinition[] = [
	{
		name: "get_library_overview",
		description:
			"Get high-level statistics about the Zotero library (reference count, year range, item types, top collections and tags, and data paths). Call this first to understand the library structure.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
	},
	{
		name: "list_collections_and_tags",
		description:
			"List all Zotero collections (with parent hierarchy and item counts) and all tags (with usage counts) in the library.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
	},
	{
		name: "search_references",
		description:
			"Search and filter Zotero references by keyword, tag, collection, author, item type, publication year range, or note availability. Returns concise summaries with citeKeys. Use get_reference_detail or get_literature_note for full details.",
		inputSchema: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "Space-separated keywords matched (AND) across citeKey, title, authors, abstract, publication, DOI, tags, and collections.",
				},
				tag: {
					type: "string",
					description: "Filter by tag substring (case-insensitive).",
				},
				collection: {
					type: "string",
					description: "Filter by collection or parent collection name substring (case-insensitive).",
				},
				author: {
					type: "string",
					description: "Filter by author name substring (case-insensitive).",
				},
				itemType: {
					type: "string",
					description: "Filter by Zotero itemType (e.g. journalArticle, conferencePaper, book, preprint).",
				},
				yearFrom: {
					type: "number",
					description: "Minimum publication year (inclusive).",
				},
				yearTo: {
					type: "number",
					description: "Maximum publication year (inclusive).",
				},
				hasNote: {
					type: "boolean",
					description: "If true, only return references with an Obsidian literature note; if false, only those without.",
				},
				sortBy: {
					type: "string",
					enum: ["relevance", "dateAdded", "year", "title"],
					description: "Sort order for results. Defaults to relevance when query is provided, otherwise dateAdded.",
				},
				limit: {
					type: "number",
					description: "Maximum results to return (1-100, default 20).",
				},
				offset: {
					type: "number",
					description: "Result offset for pagination (default 0).",
				},
			},
			additionalProperties: false,
		},
	},
	{
		name: "get_reference_detail",
		description:
			"Get complete metadata, abstract, attachments/PDF paths, Zotero links, and Zotero annotations/notes (converted to Markdown) for a specific reference by its citation key.",
		inputSchema: {
			type: "object",
			properties: {
				citeKey: {
					type: "string",
					description: "Better BibTeX citation key (with or without leading '@').",
				},
				includeNotes: {
					type: "boolean",
					description: "Whether to include Zotero child notes/annotations converted to Markdown (default true).",
				},
				maxNoteChars: {
					type: "number",
					description: "Maximum characters per Zotero note before truncation (default 12000).",
				},
			},
			required: ["citeKey"],
			additionalProperties: false,
		},
	},
	{
		name: "get_literature_note",
		description:
			"Read the Obsidian Markdown literature note associated with a Zotero reference by citeKey. Supports offset/maxChars for reading long notes in chunks.",
		inputSchema: {
			type: "object",
			properties: {
				citeKey: {
					type: "string",
					description: "Better BibTeX citation key (with or without leading '@').",
				},
				offset: {
					type: "number",
					description: "Character offset to start reading from (default 0).",
				},
				maxChars: {
					type: "number",
					description: "Maximum characters to return (default 20000).",
				},
			},
			required: ["citeKey"],
			additionalProperties: false,
		},
	},
	{
		name: "search_literature_notes",
		description:
			"Full-text search across all exported Obsidian Markdown literature notes in the configured export folder. Returns matching notes with citeKeys and context snippets.",
		inputSchema: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "Space-separated keywords to search for (AND match, case-insensitive).",
				},
				limit: {
					type: "number",
					description: "Maximum matching notes to return (1-50, default 15).",
				},
				maxSnippetsPerNote: {
					type: "number",
					description: "Maximum context snippets per note (1-10, default 3).",
				},
			},
			required: ["query"],
			additionalProperties: false,
		},
	},
];

const RESOURCES: McpResourceDefinition[] = [
	{
		uri: "zotero://library/overview",
		name: "Zotero Library Overview",
		description: "Summary statistics, item types, top collections, and top tags of the Zotero library.",
		mimeType: "application/json",
	},
	{
		uri: "zotero://library/collections",
		name: "Zotero Collections",
		description: "All collections in the Zotero library with parent relationships and item counts.",
		mimeType: "application/json",
	},
	{
		uri: "zotero://library/tags",
		name: "Zotero Tags",
		description: "All tags in the Zotero library with usage counts.",
		mimeType: "application/json",
	},
];

function getOptionalString(args: Record<string, unknown>, key: string): string | undefined {
	const value = args[key];
	return typeof value === "string" ? value : undefined;
}

function getOptionalNumber(args: Record<string, unknown>, key: string): number | undefined {
	const value = args[key];
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function getOptionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
	const value = args[key];
	return typeof value === "boolean" ? value : undefined;
}

function getRequiredString(args: Record<string, unknown>, key: string): string {
	const value = args[key];
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`Missing required string argument: ${key}`);
	}
	return value;
}

function formatToolResult(payload: unknown): { content: Array<{ type: "text"; text: string }> } {
	return {
		content: [
			{
				type: "text",
				text: JSON.stringify(payload, null, 2),
			},
		],
	};
}

function formatToolError(message: string): { content: Array<{ type: "text"; text: string }>; isError: true } {
	return {
		content: [{ type: "text", text: message }],
		isError: true,
	};
}

export class ZoteroMcpServer {
	private readonly service: ZoteroLibraryService;
	private readonly serverVersion: string;

	constructor(service: ZoteroLibraryService, serverVersion: string) {
		this.service = service;
		this.serverVersion = serverVersion;
	}

	handleMessage(raw: unknown): JsonRpcResponse | null {
		if (!isRecord(raw) || raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
			return {
				jsonrpc: "2.0",
				id: null,
				error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
			};
		}

		const hasId = "id" in raw;
		let id: string | number | null = null;
		if (typeof raw.id === "string" || typeof raw.id === "number") {
			id = raw.id;
		}
		const method = raw.method;
		const params = isRecord(raw.params) ? raw.params : {};

		// JSON-RPC notifications have no id and must not receive a response.
		if (!hasId) {
			return null;
		}

		try {
			switch (method) {
				case "initialize": {
					const requestedVersion = getOptionalString(params, "protocolVersion");
					const protocolVersion =
						requestedVersion && SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
							? requestedVersion
							: DEFAULT_PROTOCOL_VERSION;
					return {
						jsonrpc: "2.0",
						id,
						result: {
							protocolVersion,
							capabilities: {
								tools: { listChanged: false },
								resources: { subscribe: false, listChanged: false },
							},
							serverInfo: {
								name: "zotero-lib-view-mcp",
								version: this.serverVersion,
							},
							instructions:
								"Use get_library_overview or search_references to find papers in the user's Zotero library, then call get_reference_detail or get_literature_note for full details and user notes. Always cite sources using their citeKey (e.g. [@citeKey]).",
						},
					};
				}
				case "ping":
					return { jsonrpc: "2.0", id, result: {} };
				case "tools/list":
					return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
				case "tools/call":
					return { jsonrpc: "2.0", id, result: this.handleToolCall(params) };
				case "resources/list":
					return { jsonrpc: "2.0", id, result: { resources: RESOURCES } };
				case "resources/read":
					return { jsonrpc: "2.0", id, result: this.handleResourceRead(params) };
				default:
					return {
						jsonrpc: "2.0",
						id,
						error: { code: -32601, message: `Method not found: ${method}` },
					};
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return {
				jsonrpc: "2.0",
				id,
				error: { code: -32603, message },
			};
		}
	}

	private handleToolCall(params: Record<string, unknown>): unknown {
		const name = getOptionalString(params, "name");
		if (!name) {
			return formatToolError("Missing tool name");
		}
		const args = isRecord(params.arguments) ? params.arguments : {};

		try {
			switch (name) {
				case "get_library_overview":
					return formatToolResult(this.service.getLibraryOverview());

				case "list_collections_and_tags":
					return formatToolResult(this.service.listCollectionsAndTags());

				case "search_references": {
					const sortByRaw = getOptionalString(args, "sortBy");
					const sortBy =
						sortByRaw === "relevance" ||
						sortByRaw === "dateAdded" ||
						sortByRaw === "year" ||
						sortByRaw === "title"
							? sortByRaw
							: undefined;
					return formatToolResult(
						this.service.searchReferences({
							query: getOptionalString(args, "query"),
							tag: getOptionalString(args, "tag"),
							collection: getOptionalString(args, "collection"),
							author: getOptionalString(args, "author"),
							itemType: getOptionalString(args, "itemType"),
							yearFrom: getOptionalNumber(args, "yearFrom"),
							yearTo: getOptionalNumber(args, "yearTo"),
							hasNote: getOptionalBoolean(args, "hasNote"),
							sortBy,
							limit: getOptionalNumber(args, "limit"),
							offset: getOptionalNumber(args, "offset"),
						}),
					);
				}

				case "get_reference_detail": {
					const citeKey = getRequiredString(args, "citeKey");
					const detail = this.service.getReferenceDetail(citeKey, {
						includeNotes: getOptionalBoolean(args, "includeNotes"),
						maxNoteChars: getOptionalNumber(args, "maxNoteChars"),
					});
					if (!detail) {
						return formatToolError(`Reference not found for citeKey "${citeKey}".`);
					}
					return formatToolResult(detail);
				}

				case "get_literature_note": {
					const citeKey = getRequiredString(args, "citeKey");
					const note = this.service.getLiteratureNote(citeKey, {
						offset: getOptionalNumber(args, "offset"),
						maxChars: getOptionalNumber(args, "maxChars"),
					});
					if (!note) {
						return formatToolError(
							`Obsidian literature note not found for citeKey "${citeKey}". Try get_reference_detail to read Zotero metadata and notes instead.`,
						);
					}
					return formatToolResult(note);
				}

				case "search_literature_notes": {
					const query = getRequiredString(args, "query");
					return formatToolResult(
						this.service.searchLiteratureNotes(query, {
							limit: getOptionalNumber(args, "limit"),
							maxSnippetsPerNote: getOptionalNumber(args, "maxSnippetsPerNote"),
						}),
					);
				}

				default:
					return formatToolError(`Unknown tool: ${name}`);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return formatToolError(message);
		}
	}

	private handleResourceRead(params: Record<string, unknown>): unknown {
		const uri = getRequiredString(params, "uri");
		if (uri === "zotero://library/overview") {
			return {
				contents: [
					{
						uri,
						mimeType: "application/json",
						text: JSON.stringify(this.service.getLibraryOverview(), null, 2),
					},
				],
			};
		}
		if (uri === "zotero://library/collections") {
			const { collections } = this.service.listCollectionsAndTags();
			return {
				contents: [
					{
						uri,
						mimeType: "application/json",
						text: JSON.stringify(collections, null, 2),
					},
				],
			};
		}
		if (uri === "zotero://library/tags") {
			const { tags } = this.service.listCollectionsAndTags();
			return {
				contents: [
					{
						uri,
						mimeType: "application/json",
						text: JSON.stringify(tags, null, 2),
					},
				],
			};
		}
		throw new Error(`Resource not found: ${uri}`);
	}
}

export function attachStdioTransport(
	server: ZoteroMcpServer,
	input: NodeJS.ReadableStream,
	output: NodeJS.WritableStream,
): void {
	let buffer = Buffer.alloc(0);
	let framingMode: "auto" | "newline" | "content-length" = "auto";

	const writeResponse = (response: JsonRpcResponse): void => {
		const payload = JSON.stringify(response);
		if (framingMode === "content-length") {
			const byteLen = Buffer.byteLength(payload, "utf8");
			output.write(`Content-Length: ${byteLen}\r\n\r\n${payload}`);
		} else {
			output.write(`${payload}\n`);
		}
	};

	const processJsonText = (text: string): void => {
		const trimmed = text.trim();
		if (!trimmed) return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			writeResponse({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32700, message: "Parse error: invalid JSON" },
			});
			return;
		}
		const response = server.handleMessage(parsed);
		if (response !== null) {
			writeResponse(response);
		}
	};

	const drainBuffer = (): void => {
		while (buffer.length > 0) {
			// Skip leading blank newlines in auto/newline mode
			if (framingMode !== "content-length") {
				let start = 0;
				while (start < buffer.length && (buffer[start] === 0x0a || buffer[start] === 0x0d)) {
					start += 1;
				}
				if (start > 0) {
					buffer = buffer.subarray(start);
				}
				if (buffer.length === 0) return;
			}

			const headerProbe = buffer.subarray(0, Math.min(buffer.length, 32)).toString("ascii");
			if (framingMode === "content-length" || headerProbe.toLowerCase().startsWith("content-length:")) {
				framingMode = "content-length";
				const separatorIndex = buffer.indexOf("\r\n\r\n");
				if (separatorIndex === -1) return;

				const headerText = buffer.subarray(0, separatorIndex).toString("ascii");
				const lengthMatch = headerText.match(/content-length:\s*(\d+)/i);
				if (!lengthMatch) {
					buffer = buffer.subarray(separatorIndex + 4);
					writeResponse({
						jsonrpc: "2.0",
						id: null,
						error: { code: -32700, message: "Invalid Content-Length header" },
					});
					continue;
				}

				const bodyLength = Number(lengthMatch[1]);
				const bodyStart = separatorIndex + 4;
				if (buffer.length < bodyStart + bodyLength) return;

				const body = buffer.subarray(bodyStart, bodyStart + bodyLength).toString("utf8");
				buffer = buffer.subarray(bodyStart + bodyLength);
				processJsonText(body);
				continue;
			}

			framingMode = "newline";
			const newlineIndex = buffer.indexOf(0x0a);
			if (newlineIndex === -1) return;

			const line = buffer.subarray(0, newlineIndex).toString("utf8");
			buffer = buffer.subarray(newlineIndex + 1);
			processJsonText(line);
		}
	};

	input.on("data", (chunk: Buffer | string) => {
		const chunkBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
		buffer = Buffer.concat([buffer, chunkBuffer]);
		drainBuffer();
	});

	input.on("end", () => {
		if (framingMode !== "content-length" && buffer.length > 0) {
			const remainder = buffer.toString("utf8");
			buffer = Buffer.alloc(0);
			processJsonText(remainder);
		}
	});
}
