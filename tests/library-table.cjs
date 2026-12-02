const assert = require("node:assert/strict");
const vm = require("node:vm");
const esbuild = require("esbuild");

function bundle(entry) {
	const result = esbuild.buildSync({
		entryPoints: [entry],
		bundle: true,
		platform: "node",
		format: "cjs",
		external: ["obsidian"],
		write: false,
	});
	const context = { exports: {}, module: { exports: {} }, require };
	vm.runInNewContext(result.outputFiles[0].text, context);
	return context.module.exports;
}

const {
	renderLibraryTableMarkdown,
	resolveLibraryTableOutputPath,
	escapeMarkdownTableCell,
} = bundle("src/library-table.ts");

assert.equal(escapeMarkdownTableCell("A | B\nC"), "A \\| B C");
assert.equal(resolveLibraryTableOutputPath("", "References"), "References/Zotero Library Table.md");
assert.equal(resolveLibraryTableOutputPath("", ""), "Zotero Library Table.md");
assert.equal(resolveLibraryTableOutputPath("AI/Library", "References"), "AI/Library.md");
assert.equal(resolveLibraryTableOutputPath("/AI/Library.md", "References"), "AI/Library.md");

const entries = [
	{
		citeKey: "beta2024",
		year: "2024",
		itemType: "Journal Article",
		title: "Bioactive Glass | Part 1\nOverview",
		authors: "Alice Smith",
		publication: "Biomaterials",
		tags: "bioactive glass, bone",
		tagsArray: ["bioactive glass", "bone"],
		collections: "Glass",
		parentCollections: "Materials",
		dateAdded: "2026-01-01T00:00:00Z",
		dateAddedShort: "2026-01-01",
		url: "https://example.org/beta",
		zoteroLink: "zotero://select/library/items/B1",
		pdfLink: "zotero://open-pdf/library/items/BPDF",
		pdfName: "beta2024.pdf",
		rawEntry: {},
		rawData: { items: [], collections: {} },
		notePathShort: "References/@beta2024.md",
		noteFile: { basename: "@beta2024", path: "References/@beta2024.md" },
		customFieldValues: { DOI: "10.1000/beta" },
		searchText: "beta2024",
	},
	{
		citeKey: "alpha2026",
		year: "2026",
		itemType: "Journal Article",
		title: "Magnesium Alloy Immunity",
		authors: "Bob Lee",
		publication: "Nature Materials",
		tags: "magnesium",
		tagsArray: ["magnesium"],
		collections: "Mg",
		parentCollections: "",
		dateAdded: "2026-02-01T00:00:00Z",
		dateAddedShort: "2026-02-01",
		url: "",
		zoteroLink: "zotero://select/library/items/A1",
		pdfLink: "",
		pdfName: "",
		rawEntry: {},
		rawData: { items: [], collections: {} },
		notePathShort: "References/@alpha2026.md",
		noteFile: null,
		customFieldValues: { DOI: "10.1000/alpha" },
		searchText: "alpha2026",
	},
];

const markdown = renderLibraryTableMarkdown({
	entries,
	columns: ["Obsidian Notes", "Year", "Title", "Publication", "Tags", "Added", "DOI|DOI|", "Action|Actions|"],
	normalizeColumn: col => col,
	resolveColumnField: col => col.split("|")[1] || col.split("|")[0],
	compareEntries: (a, b, _col, dir) => {
		const factor = dir === "desc" ? -1 : 1;
		return a.dateAdded.localeCompare(b.dateAdded) * factor;
	},
	sortColumn: "Added",
	sortDirection: "desc",
	bibPath: "Obsidian plugins/References/My Library.json",
	generatedAt: new Date("2026-12-02T03:00:00.000Z"),
});

assert.match(markdown, /references: 2/);
assert.match(markdown, /years: "2024-2026"/);
assert.match(markdown, /\| Obsidian Notes \| Year \| Title \| Publication \| Tags \| Added \| DOI \| Action \|/);

const rows = markdown.split("\n").filter(line => line.startsWith("| "));
assert.equal(rows.length, 4); // header + separator + 2 data rows
// Sorted by Added desc: alpha2026 comes first, beta2024 second
assert.match(rows[2], /\[\[References\/@alpha2026\]\].*Magnesium Alloy Immunity.*10\.1000\/alpha/);
assert.match(rows[3], /\[\[References\/@beta2024\]\].*Bioactive Glass \\\| Part 1 Overview.*\[PDF\]\(zotero:\/\/open-pdf\/library\/items\/BPDF\).*\[Web\]\(https:\/\/example\.org\/beta\).*\[\[References\/@beta2024\\\|Note\]\]/);

console.log("Passed: library table Markdown rendering, sorting, escaping, and path resolution.");
