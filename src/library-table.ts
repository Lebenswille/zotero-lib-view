import type { LibraryEntry } from "./types";

export interface LibraryTableRenderOptions {
	entries: LibraryEntry[];
	columns: string[];
	normalizeColumn: (column: string) => string;
	resolveColumnField: (column: string) => string;
	compareEntries: (
		firstEntry: LibraryEntry,
		secondEntry: LibraryEntry,
		column: string,
		direction: "asc" | "desc",
	) => number;
	sortColumn: string;
	sortDirection: "asc" | "desc";
	bibPath: string;
	generatedAt?: Date;
}

export function escapeMarkdownTableCell(value: string): string {
	return String(value || "")
		.replace(/\r?\n+/g, " ")
		.replace(/\|/g, "\\|")
		.replace(/\s+/g, " ")
		.trim();
}

function getEntryNoteTitle(entry: LibraryEntry): string {
	return (
		entry.noteFile?.basename ||
		entry.notePathShort.split("/").pop()?.replace(/\.md$/i, "") ||
		entry.citeKey
	);
}

function formatObsidianNoteLink(entry: LibraryEntry): string {
	const noteTitle = getEntryNoteTitle(entry);
	const rawTarget = (entry.noteFile?.path || entry.notePathShort || noteTitle).replace(/\.md$/i, "");
	if (!rawTarget) return noteTitle;
	const targetBase = rawTarget.split("/").pop() || rawTarget;
	if (targetBase === noteTitle) {
		return `[[${rawTarget}]]`;
	}
	return `[[${rawTarget}|${noteTitle}]]`;
}

function formatActionsCell(entry: LibraryEntry): string {
	const links: string[] = [];
	if (entry.pdfLink !== "") {
		links.push(`[PDF](${entry.pdfLink})`);
	}
	if (entry.url !== "") {
		links.push(`[Web](${entry.url})`);
	}
	if (entry.zoteroLink !== "") {
		links.push(`[Zotero](${entry.zoteroLink})`);
	}
	if (entry.noteFile != null) {
		const target = entry.noteFile.path.replace(/\.md$/i, "");
		links.push(`[[${target}|Note]]`);
	}
	return links.join(" · ");
}

export function formatLibraryTableCell(entry: LibraryEntry, field: string): string {
	if (field === "Obsidian Notes") {
		return escapeMarkdownTableCell(formatObsidianNoteLink(entry));
	}
	if (field === "citationKey") {
		return escapeMarkdownTableCell(entry.citeKey);
	}
	if (field === "date" || field === "Year") {
		return escapeMarkdownTableCell(entry.year);
	}
	if (field === "itemType" || field === "Type") {
		return escapeMarkdownTableCell(entry.itemType);
	}
	if (field === "title" || field === "Title") {
		return escapeMarkdownTableCell(entry.title);
	}
	if (field === "creators" || field === "Authors") {
		return escapeMarkdownTableCell(entry.authors);
	}
	if (field === "publicationTitle" || field === "Publication") {
		return escapeMarkdownTableCell(entry.publication);
	}
	if (field === "tags" || field === "Tags") {
		return escapeMarkdownTableCell(entry.tags);
	}
	if (field === "collections" || field === "Collections") {
		return escapeMarkdownTableCell(entry.collections);
	}
	if (field === "parentCollections" || field === "Parent Collections") {
		return escapeMarkdownTableCell(entry.parentCollections);
	}
	if (field === "dateAdded" || field === "Added") {
		return escapeMarkdownTableCell(entry.dateAddedShort);
	}
	if (field === "Actions") {
		return escapeMarkdownTableCell(formatActionsCell(entry));
	}
	return escapeMarkdownTableCell((entry.customFieldValues || {})[field] || "");
}

export function resolveLibraryTableOutputPath(configuredPath: string, exportPath: string): string {
	const trimmed = String(configuredPath || "").trim().replace(/^\/+/, "");
	let targetPath = trimmed;
	if (targetPath === "") {
		const normalizedExport = String(exportPath || "").trim().replace(/^\/+|\/+$/g, "");
		targetPath = normalizedExport
			? `${normalizedExport}/Zotero Library Table.md`
			: "Zotero Library Table.md";
	}
	if (!targetPath.toLowerCase().endsWith(".md")) {
		targetPath = `${targetPath}.md`;
	}
	return targetPath;
}

function yamlQuote(value: string): string {
	return JSON.stringify(value);
}

export function renderLibraryTableMarkdown(options: LibraryTableRenderOptions): string {
	const {
		entries,
		columns,
		normalizeColumn,
		resolveColumnField,
		compareEntries,
		sortColumn,
		sortDirection,
		bibPath,
		generatedAt = new Date(),
	} = options;

	const normalizedSortColumn = normalizeColumn(sortColumn || "Added");
	const sortedEntries = entries.slice().sort((first, second) =>
		compareEntries(first, second, normalizedSortColumn, sortDirection),
	);

	const resolvedColumns = columns.map(columnString => {
		const normalized = normalizeColumn(columnString);
		const label = normalized.split("|")[0] || normalized;
		const field = resolveColumnField(normalized);
		return {
			label: escapeMarkdownTableCell(label),
			field,
		};
	});

	const years = sortedEntries
		.map(entry => Number(entry.year))
		.filter(year => Number.isFinite(year) && year > 0);
	const tags = [...new Set(sortedEntries.flatMap(entry => entry.tagsArray))];
	const publications = [...new Set(sortedEntries.map(entry => entry.publication).filter(value => value !== ""))];
	const yearSummary = years.length > 0 ? `${Math.min(...years)}-${Math.max(...years)}` : "N/A";
	const sourceLabel = bibPath || "My Library.json";

	const headerRow = `| ${resolvedColumns.map(col => col.label).join(" | ")} |`;
	const separatorRow = `| ${resolvedColumns.map(() => "---").join(" | ")} |`;
	const bodyRows = sortedEntries.map(entry => {
		const cells = resolvedColumns.map(col => formatLibraryTableCell(entry, col.field));
		return `| ${cells.join(" | ")} |`;
	});

	const lines: string[] = [
		"---",
		`source: ${yamlQuote(sourceLabel)}`,
		`references: ${sortedEntries.length}`,
		`years: ${yamlQuote(yearSummary)}`,
		`tags_count: ${tags.length}`,
		`publications_count: ${publications.length}`,
		`sort_column: ${yamlQuote(normalizedSortColumn)}`,
		`sort_direction: ${yamlQuote(sortDirection)}`,
		`updated: ${yamlQuote(generatedAt.toISOString())}`,
		"---",
		"",
		"# Zotero Library Table",
		"",
		`> Generated by Zotero Lib View · Source: \`${sourceLabel}\` · References: ${sortedEntries.length} · Years: ${yearSummary} · Tags: ${tags.length} · Publications: ${publications.length}`,
		"",
		headerRow,
		separatorRow,
		...bodyRows,
		"",
	];

	return lines.join("\n");
}
