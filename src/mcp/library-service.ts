import * as fs from "node:fs";
import * as path from "node:path";
import TurndownService from "turndown";
import { parseBibData } from "../bib-data";
import type { BibData, Collection, Creator, Reference } from "../types";
import type { McpRuntimeConfig } from "./config";

export interface IndexedReference {
	citeKey: string;
	title: string;
	authors: string;
	year: string;
	yearNumber: number | null;
	itemType: string;
	publication: string;
	doi: string;
	url: string;
	abstract: string;
	tags: string[];
	collections: string[];
	parentCollections: string[];
	dateAdded: string;
	dateModified: string;
	zoteroLink: string;
	pdfLink: string;
	pdfPath: string;
	noteRelativePath: string | null;
	noteAbsolutePath: string | null;
	hasNote: boolean;
	raw: Reference;
	searchText: string;
}

export interface ReferenceSummary {
	citeKey: string;
	title: string;
	authors: string;
	year: string;
	itemType: string;
	publication: string;
	doi: string;
	tags: string[];
	collections: string[];
	dateAdded: string;
	zoteroLink: string;
	hasNote: boolean;
	notePath: string | null;
	hasAbstract: boolean;
	zoteroNotesCount: number;
}

export interface SearchReferencesOptions {
	query?: string;
	tag?: string;
	collection?: string;
	author?: string;
	itemType?: string;
	yearFrom?: number;
	yearTo?: number;
	hasNote?: boolean;
	sortBy?: "relevance" | "dateAdded" | "year" | "title";
	limit?: number;
	offset?: number;
}

export interface SearchReferencesResult {
	total: number;
	returned: number;
	offset: number;
	limit: number;
	items: ReferenceSummary[];
}

export interface ReferenceDetailOptions {
	includeNotes?: boolean;
	maxNoteChars?: number;
}

export interface ReferenceDetail {
	citeKey: string;
	title: string;
	authors: string;
	creators: Creator[];
	year: string;
	date: string;
	itemType: string;
	publication: string;
	volume: string;
	issue: string;
	pages: string;
	doi: string;
	url: string;
	abstract: string;
	tags: string[];
	collections: string[];
	parentCollections: string[];
	dateAdded: string;
	dateModified: string;
	zoteroLink: string;
	pdfLink: string;
	pdfPath: string;
	hasNote: boolean;
	notePath: string | null;
	attachments: Array<{
		title: string;
		path: string;
		contentType: string;
		zoteroOpenPdfLink: string;
	}>;
	zoteroNotes: Array<{
		key: string;
		dateModified: string;
		tags: string[];
		markdown: string;
		truncated: boolean;
	}>;
}

export interface LiteratureNoteResult {
	citeKey: string;
	title: string;
	notePath: string;
	totalChars: number;
	offset: number;
	returnedChars: number;
	truncated: boolean;
	content: string;
}

export interface NoteSearchHit {
	citeKey: string | null;
	title: string | null;
	notePath: string;
	matchCount: number;
	snippets: string[];
}

export interface SearchLiteratureNotesResult {
	query: string;
	totalMatches: number;
	returned: number;
	hits: NoteSearchHit[];
}

export interface CollectionInfo {
	key: string;
	name: string;
	parentKey: string;
	parentName: string | null;
	itemCount: number;
}

export interface TagInfo {
	tag: string;
	count: number;
}

export interface LibraryOverview {
	bibPath: string;
	vaultPath: string;
	exportPath: string;
	totalReferences: number;
	referencesWithNotes: number;
	referencesWithAbstracts: number;
	yearRange: { min: number | null; max: number | null };
	itemTypes: Array<{ itemType: string; count: number }>;
	topCollections: CollectionInfo[];
	topTags: TagInfo[];
	bibLastModified: string;
}

function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function normalizeYear(dateValue: string): { year: string; yearNumber: number | null } {
	const match = dateValue.match(/\b(\d{4})\b/);
	if (!match) return { year: "", yearNumber: null };
	const parsed = Number(match[1]);
	return {
		year: match[1],
		yearNumber: Number.isFinite(parsed) ? parsed : null,
	};
}

function formatCreators(creators: Creator[], divider: string): string {
	const primaryTypes = new Set(["author", "presenter", "director", "inventor", "podcaster", "programmer", "artist"]);
	const primary = creators.filter(c => primaryTypes.has(c.creatorType));
	const list = primary.length > 0 ? primary : creators;
	const names = list
		.map(creator => {
			if (creator.name) return creator.name.trim();
			return [creator.firstName || "", creator.lastName || ""].join(" ").trim();
		})
		.filter(name => name.length > 0);
	const sep = divider === "," ? ", " : `${divider} `;
	return names.join(sep);
}

function extractTags(item: Reference): string[] {
	const seen = new Set<string>();
	const tags: string[] = [];
	const pushTag = (raw: string): void => {
		const trimmed = raw.trim();
		if (!trimmed || seen.has(trimmed)) return;
		seen.add(trimmed);
		tags.push(trimmed);
	};

	if (Array.isArray(item.tags)) {
		for (const tagObj of item.tags) {
			if (tagObj && typeof tagObj.tag === "string") pushTag(tagObj.tag);
		}
	}
	if (Array.isArray(item.zoteroTags)) {
		for (const tag of item.zoteroTags) {
			if (typeof tag === "string") pushTag(tag);
		}
	}
	return tags;
}

function buildCollectionMaps(data: BibData): {
	byItemKey: Map<string, Collection[]>;
	byKey: Map<string, Collection>;
} {
	const byKey = new Map<string, Collection>();
	const byItemKey = new Map<string, Collection[]>();

	for (const collection of Object.values(data.collections)) {
		byKey.set(collection.key, collection);
	}

	for (const collection of Object.values(data.collections)) {
		for (const itemKey of collection.items) {
			const list = byItemKey.get(itemKey);
			if (list) {
				list.push(collection);
			} else {
				byItemKey.set(itemKey, [collection]);
			}
		}
	}

	return { byItemKey, byKey };
}

function sanitizeFileName(name: string): string {
	return name.replace(/[\\/:*?"<>|]/g, "-").trim();
}

function renderExportFileName(template: string, item: Reference, year: string, authors: string): string {
	const replacements: Record<string, string> = {
		citeKey: item.citationKey || item.citeKey,
		citekey: item.citationKey || item.citeKey,
		citationKey: item.citationKey || item.citeKey,
		title: item.title || "",
		year,
		author: authors,
		authors,
		itemType: item.itemType || "",
	};

	const rendered = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, rawKey: string) => {
		const key = rawKey.trim();
		if (Object.prototype.hasOwnProperty.call(replacements, key)) {
			return replacements[key];
		}
		const fallback = item[key];
		return typeof fallback === "string" || typeof fallback === "number" ? String(fallback) : "";
	});

	const cleaned = sanitizeFileName(rendered || `@${item.citationKey}`);
	return cleaned.endsWith(".md") ? cleaned : `${cleaned}.md`;
}

function listMarkdownFilesRecursive(dirPath: string): string[] {
	if (!fs.existsSync(dirPath)) return [];
	const results: string[] = [];
	const stack: string[] = [dirPath];

	while (stack.length > 0) {
		const current = stack.pop();
		if (!current) continue;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(current, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".")) continue;
			const fullPath = path.join(current, entry.name);
			if (entry.isDirectory()) {
				stack.push(fullPath);
			} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
				results.push(fullPath);
			}
		}
	}

	return results;
}

function htmlNoteToMarkdown(turndown: TurndownService, rawHtml: string): string {
	if (!rawHtml.trim()) return "";
	try {
		return turndown.turndown(rawHtml).replace(/\n{3,}/g, "\n\n").trim();
	} catch {
		return rawHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
	}
}

function toPosixRelative(baseDir: string, targetPath: string): string {
	return path.relative(baseDir, targetPath).split(path.sep).join("/");
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

export class ZoteroLibraryService {
	private readonly config: McpRuntimeConfig;
	private readonly turndown: TurndownService;
	private cachedBibMtimeMs = -1;
	private cachedBibSize = -1;
	private cachedBibLastModified = "";
	private cachedData: BibData | null = null;
	private cachedEntries: IndexedReference[] = [];
	private cachedByCiteKey: Map<string, IndexedReference> = new Map();

	constructor(config: McpRuntimeConfig) {
		this.config = config;
		this.turndown = new TurndownService({
			headingStyle: "atx",
			bulletListMarker: "-",
		});
	}

	getConfig(): McpRuntimeConfig {
		return this.config;
	}

	private ensureLoaded(): void {
		if (!fs.existsSync(this.config.bibPath)) {
			throw new Error(
				`Better BibTeX JSON file not found at "${this.config.bibPath}". ` +
				`Pass --bib <path> or --vault <path> (or set ZOTERO_LIB_BIB / ZOTERO_LIB_VAULT).`,
			);
		}

		const stat = fs.statSync(this.config.bibPath);
		if (
			this.cachedData !== null &&
			stat.mtimeMs === this.cachedBibMtimeMs &&
			stat.size === this.cachedBibSize
		) {
			return;
		}

		const rawJson = fs.readFileSync(this.config.bibPath, "utf8");
		const data = parseBibData(rawJson);
		const { byItemKey, byKey } = buildCollectionMaps(data);

		const existingNotesByBaseName = new Map<string, string>();
		for (const filePath of listMarkdownFilesRecursive(this.config.exportPath)) {
			const baseName = path.basename(filePath).toLowerCase();
			if (!existingNotesByBaseName.has(baseName)) {
				existingNotesByBaseName.set(baseName, filePath);
			}
		}

		const entries: IndexedReference[] = [];
		const byCiteKey = new Map<string, IndexedReference>();

		for (const item of data.items) {
			const citeKey = item.citationKey || item.citeKey;
			if (!citeKey) continue;

			const { year, yearNumber } = normalizeYear(item.date || item.year || "");
			const authors = formatCreators(item.creators || [], this.config.multipleFieldsDivider);
			const tags = extractTags(item);
			const abstractText = asString(item["abstractNote"]);
			const doi = asString(item["DOI"]) || asString(item["doi"]);

			const itemCollections = byItemKey.get(item.itemKey) || [];
			const collections = [...new Set(itemCollections.map(c => c.name).filter(Boolean))];
			const parentCollections = [
				...new Set(
					itemCollections
						.map(c => (c.parent ? byKey.get(c.parent)?.name || "" : ""))
						.filter(Boolean),
				),
			];

			const pdfAttachment = item.attachments.find(
				a => a.contentType === "application/pdf" || a.path.toLowerCase().endsWith(".pdf"),
			);

			const expectedFileName = renderExportFileName(this.config.exportTitle, item, year, authors);
			const directCandidate = path.join(this.config.exportPath, expectedFileName);
			let noteAbsolutePath: string | null = null;
			if (fs.existsSync(directCandidate)) {
				noteAbsolutePath = directCandidate;
			} else {
				const fallbackNames = [
					expectedFileName.toLowerCase(),
					`@${citeKey}.md`.toLowerCase(),
					`${citeKey}.md`.toLowerCase(),
				];
				for (const name of fallbackNames) {
					const found = existingNotesByBaseName.get(name);
					if (found) {
						noteAbsolutePath = found;
						break;
					}
				}
			}

			const noteRelativePath = noteAbsolutePath
				? toPosixRelative(this.config.vaultPath, noteAbsolutePath)
				: null;

			const searchParts = [
				citeKey,
				item.title || "",
				authors,
				year,
				item.publicationTitle || "",
				doi,
				abstractText,
				tags.join(" "),
				collections.join(" "),
				parentCollections.join(" "),
			];

			const indexed: IndexedReference = {
				citeKey,
				title: item.title || "",
				authors,
				year,
				yearNumber,
				itemType: item.itemType || "",
				publication: item.publicationTitle || "",
				doi,
				url: item.url || "",
				abstract: abstractText,
				tags,
				collections,
				parentCollections,
				dateAdded: item.dateAdded || "",
				dateModified: item.dateModified || "",
				zoteroLink: item.select || item.uri || "",
				pdfLink: (pdfAttachment?.select || "").replace("select", "open-pdf"),
				pdfPath: pdfAttachment?.path || "",
				noteRelativePath,
				noteAbsolutePath,
				hasNote: noteAbsolutePath !== null,
				raw: item,
				searchText: searchParts.join(" ").toLowerCase(),
			};

			entries.push(indexed);
			byCiteKey.set(citeKey.toLowerCase(), indexed);
		}

		entries.sort(
			(a, b) =>
				b.dateAdded.localeCompare(a.dateAdded) ||
				a.citeKey.localeCompare(b.citeKey),
		);

		this.cachedData = data;
		this.cachedEntries = entries;
		this.cachedByCiteKey = byCiteKey;
		this.cachedBibMtimeMs = stat.mtimeMs;
		this.cachedBibSize = stat.size;
		this.cachedBibLastModified = stat.mtime.toISOString();
	}

	private toSummary(entry: IndexedReference): ReferenceSummary {
		return {
			citeKey: entry.citeKey,
			title: entry.title,
			authors: entry.authors,
			year: entry.year,
			itemType: entry.itemType,
			publication: entry.publication,
			doi: entry.doi,
			tags: entry.tags,
			collections: entry.collections,
			dateAdded: entry.dateAdded,
			zoteroLink: entry.zoteroLink,
			hasNote: entry.hasNote,
			notePath: entry.noteRelativePath,
			hasAbstract: entry.abstract.length > 0,
			zoteroNotesCount: entry.raw.notes.length,
		};
	}

	getLibraryOverview(): LibraryOverview {
		this.ensureLoaded();
		const { collections, tags } = this.listCollectionsAndTags();

		let minYear: number | null = null;
		let maxYear: number | null = null;
		let withNotes = 0;
		let withAbstracts = 0;
		const typeCounts = new Map<string, number>();

		for (const entry of this.cachedEntries) {
			if (entry.hasNote) withNotes += 1;
			if (entry.abstract.length > 0) withAbstracts += 1;
			if (entry.yearNumber !== null) {
				if (minYear === null || entry.yearNumber < minYear) minYear = entry.yearNumber;
				if (maxYear === null || entry.yearNumber > maxYear) maxYear = entry.yearNumber;
			}
			const itemType = entry.itemType || "unknown";
			typeCounts.set(itemType, (typeCounts.get(itemType) || 0) + 1);
		}

		const itemTypes = [...typeCounts.entries()]
			.map(([itemType, count]) => ({ itemType, count }))
			.sort((a, b) => b.count - a.count || a.itemType.localeCompare(b.itemType));

		return {
			bibPath: toPosixRelative(this.config.vaultPath, this.config.bibPath),
			vaultPath: this.config.vaultPath,
			exportPath: toPosixRelative(this.config.vaultPath, this.config.exportPath),
			totalReferences: this.cachedEntries.length,
			referencesWithNotes: withNotes,
			referencesWithAbstracts: withAbstracts,
			yearRange: { min: minYear, max: maxYear },
			itemTypes,
			topCollections: collections.slice(0, 25),
			topTags: tags.slice(0, 30),
			bibLastModified: this.cachedBibLastModified,
		};
	}

	listCollectionsAndTags(): { collections: CollectionInfo[]; tags: TagInfo[] } {
		this.ensureLoaded();
		const data = this.cachedData;
		const byKey = new Map<string, Collection>();
		if (data) {
			for (const col of Object.values(data.collections)) {
				byKey.set(col.key, col);
			}
		}

		const collections: CollectionInfo[] = data
			? Object.values(data.collections)
				.map(col => ({
					key: col.key,
					name: col.name,
					parentKey: col.parent || "",
					parentName: col.parent ? byKey.get(col.parent)?.name || null : null,
					itemCount: col.items.length,
				}))
				.sort((a, b) => b.itemCount - a.itemCount || a.name.localeCompare(b.name))
			: [];

		const tagCounts = new Map<string, number>();
		for (const entry of this.cachedEntries) {
			for (const tag of entry.tags) {
				tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
			}
		}

		const tags: TagInfo[] = [...tagCounts.entries()]
			.map(([tag, count]) => ({ tag, count }))
			.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

		return { collections, tags };
	}

	searchReferences(options: SearchReferencesOptions = {}): SearchReferencesResult {
		this.ensureLoaded();

		const queryTokens = (options.query || "")
			.toLowerCase()
			.trim()
			.split(/\s+/)
			.filter(Boolean);
		const tagFilter = (options.tag || "").toLowerCase().trim();
		const collectionFilter = (options.collection || "").toLowerCase().trim();
		const authorFilter = (options.author || "").toLowerCase().trim();
		const itemTypeFilter = (options.itemType || "").toLowerCase().trim();

		const scored: Array<{ entry: IndexedReference; score: number }> = [];

		for (const entry of this.cachedEntries) {
			if (tagFilter && !entry.tags.some(t => t.toLowerCase().includes(tagFilter))) {
				continue;
			}
			if (
				collectionFilter &&
				!entry.collections.some(c => c.toLowerCase().includes(collectionFilter)) &&
				!entry.parentCollections.some(c => c.toLowerCase().includes(collectionFilter))
			) {
				continue;
			}
			if (authorFilter && !entry.authors.toLowerCase().includes(authorFilter)) {
				continue;
			}
			if (itemTypeFilter && entry.itemType.toLowerCase() !== itemTypeFilter) {
				continue;
			}
			if (typeof options.yearFrom === "number") {
				if (entry.yearNumber === null || entry.yearNumber < options.yearFrom) continue;
			}
			if (typeof options.yearTo === "number") {
				if (entry.yearNumber === null || entry.yearNumber > options.yearTo) continue;
			}
			if (typeof options.hasNote === "boolean" && entry.hasNote !== options.hasNote) {
				continue;
			}

			let score = 0;
			if (queryTokens.length > 0) {
				let matchedAll = true;
				const titleLower = entry.title.toLowerCase();
				const citeLower = entry.citeKey.toLowerCase();
				const authorsLower = entry.authors.toLowerCase();
				const tagsLower = entry.tags.join(" ").toLowerCase();

				for (const token of queryTokens) {
					if (!entry.searchText.includes(token)) {
						matchedAll = false;
						break;
					}
					if (citeLower === token) score += 20;
					else if (citeLower.includes(token)) score += 10;
					if (titleLower.includes(token)) score += 8;
					if (authorsLower.includes(token)) score += 4;
					if (tagsLower.includes(token)) score += 4;
					score += 1;
				}
				if (!matchedAll) continue;
			}

			scored.push({ entry, score });
		}

		const sortBy = options.sortBy || (queryTokens.length > 0 ? "relevance" : "dateAdded");
		scored.sort((a, b) => {
			if (sortBy === "relevance") {
				return (
					b.score - a.score ||
					b.entry.dateAdded.localeCompare(a.entry.dateAdded) ||
					a.entry.citeKey.localeCompare(b.entry.citeKey)
				);
			}
			if (sortBy === "year") {
				return (
					(b.entry.yearNumber ?? -1) - (a.entry.yearNumber ?? -1) ||
					a.entry.citeKey.localeCompare(b.entry.citeKey)
				);
			}
			if (sortBy === "title") {
				return a.entry.title.localeCompare(b.entry.title);
			}
			return (
				b.entry.dateAdded.localeCompare(a.entry.dateAdded) ||
				a.entry.citeKey.localeCompare(b.entry.citeKey)
			);
		});

		const limit = clamp(options.limit ?? 20, 1, 100);
		const offset = Math.max(0, options.offset ?? 0);
		const slice = scored.slice(offset, offset + limit);

		return {
			total: scored.length,
			returned: slice.length,
			offset,
			limit,
			items: slice.map(s => this.toSummary(s.entry)),
		};
	}

	getReferenceDetail(citeKey: string, options: ReferenceDetailOptions = {}): ReferenceDetail | null {
		this.ensureLoaded();
		const normalizedKey = citeKey.trim().replace(/^@/, "").toLowerCase();
		const entry = this.cachedByCiteKey.get(normalizedKey);
		if (!entry) return null;

		const includeNotes = options.includeNotes ?? true;
		const maxNoteChars = clamp(options.maxNoteChars ?? 12000, 200, 100000);

		const zoteroNotes = includeNotes
			? entry.raw.notes.map(note => {
				const fullMarkdown = htmlNoteToMarkdown(this.turndown, note.note || "");
				const truncated = fullMarkdown.length > maxNoteChars;
				return {
					key: note.key,
					dateModified: note.dateModified || "",
					tags: Array.isArray(note.tags) ? note.tags : [],
					markdown: truncated ? fullMarkdown.slice(0, maxNoteChars) : fullMarkdown,
					truncated,
				};
			})
			: [];

		return {
			citeKey: entry.citeKey,
			title: entry.title,
			authors: entry.authors,
			creators: entry.raw.creators,
			year: entry.year,
			date: entry.raw.date || "",
			itemType: entry.itemType,
			publication: entry.publication,
			volume: String(entry.raw.volume ?? ""),
			issue: String(entry.raw.issue ?? ""),
			pages: entry.raw.pages || "",
			doi: entry.doi,
			url: entry.url,
			abstract: entry.abstract,
			tags: entry.tags,
			collections: entry.collections,
			parentCollections: entry.parentCollections,
			dateAdded: entry.dateAdded,
			dateModified: entry.dateModified,
			zoteroLink: entry.zoteroLink,
			pdfLink: entry.pdfLink,
			pdfPath: entry.pdfPath,
			hasNote: entry.hasNote,
			notePath: entry.noteRelativePath,
			attachments: entry.raw.attachments.map(att => ({
				title: att.title || "",
				path: att.path || "",
				contentType: att.contentType || "",
				zoteroOpenPdfLink: (att.select || "").replace("select", "open-pdf"),
			})),
			zoteroNotes,
		};
	}

	getLiteratureNote(
		citeKey: string,
		options: { offset?: number; maxChars?: number } = {},
	): LiteratureNoteResult | null {
		this.ensureLoaded();
		const normalizedKey = citeKey.trim().replace(/^@/, "").toLowerCase();
		const entry = this.cachedByCiteKey.get(normalizedKey);
		if (!entry || !entry.noteAbsolutePath || !entry.noteRelativePath) {
			return null;
		}
		if (!fs.existsSync(entry.noteAbsolutePath)) {
			return null;
		}

		const fullContent = fs.readFileSync(entry.noteAbsolutePath, "utf8");
		const offset = Math.max(0, options.offset ?? 0);
		const maxChars = clamp(options.maxChars ?? 20000, 200, 100000);
		const content = fullContent.slice(offset, offset + maxChars);

		return {
			citeKey: entry.citeKey,
			title: entry.title,
			notePath: entry.noteRelativePath,
			totalChars: fullContent.length,
			offset,
			returnedChars: content.length,
			truncated: offset + content.length < fullContent.length,
			content,
		};
	}

	searchLiteratureNotes(
		query: string,
		options: { limit?: number; maxSnippetsPerNote?: number } = {},
	): SearchLiteratureNotesResult {
		this.ensureLoaded();
		const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
		if (tokens.length === 0) {
			return { query, totalMatches: 0, returned: 0, hits: [] };
		}

		const limit = clamp(options.limit ?? 15, 1, 50);
		const maxSnippets = clamp(options.maxSnippetsPerNote ?? 3, 1, 10);

		const notePathToEntry = new Map<string, IndexedReference>();
		for (const entry of this.cachedEntries) {
			if (entry.noteAbsolutePath) {
				notePathToEntry.set(entry.noteAbsolutePath, entry);
			}
		}

		const allHits: NoteSearchHit[] = [];
		const markdownFiles = listMarkdownFilesRecursive(this.config.exportPath);

		for (const filePath of markdownFiles) {
			let content: string;
			try {
				content = fs.readFileSync(filePath, "utf8");
			} catch {
				continue;
			}
			const lower = content.toLowerCase();
			if (!tokens.every(token => lower.includes(token))) {
				continue;
			}

			const snippets: string[] = [];
			let matchCount = 0;
			const firstToken = tokens[0];
			let searchFrom = 0;

			while (searchFrom < lower.length) {
				const idx = lower.indexOf(firstToken, searchFrom);
				if (idx === -1) break;
				matchCount += 1;
				if (snippets.length < maxSnippets) {
					const start = Math.max(0, idx - 100);
					const end = Math.min(content.length, idx + firstToken.length + 140);
					const rawSnippet = content.slice(start, end).replace(/\s+/g, " ").trim();
					snippets.push(`${start > 0 ? "..." : ""}${rawSnippet}${end < content.length ? "..." : ""}`);
				}
				searchFrom = idx + firstToken.length;
			}

			const matchedEntry = notePathToEntry.get(filePath);
			allHits.push({
				citeKey: matchedEntry?.citeKey ?? null,
				title: matchedEntry?.title ?? null,
				notePath: toPosixRelative(this.config.vaultPath, filePath),
				matchCount,
				snippets,
			});
		}

		allHits.sort((a, b) => b.matchCount - a.matchCount || a.notePath.localeCompare(b.notePath));
		const sliced = allHits.slice(0, limit);

		return {
			query,
			totalMatches: allHits.length,
			returned: sliced.length,
			hits: sliced,
		};
	}
}
