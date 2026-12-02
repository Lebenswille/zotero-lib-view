const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const serverPath = path.join(repoRoot, "mcp-server.cjs");

function createFixtureVault() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "zotero-lib-view-mcp-"));
	const pluginDir = path.join(root, ".obsidian", "plugins", "zotero-lib-view");
	const bibDir = path.join(root, "Obsidian plugins", "References");
	const notesDir = path.join(root, "References");
	fs.mkdirSync(pluginDir, { recursive: true });
	fs.mkdirSync(bibDir, { recursive: true });
	fs.mkdirSync(notesDir, { recursive: true });

	const bibFile = path.join(bibDir, "My Library.json");
	const configFile = path.join(pluginDir, "data.json");

	fs.writeFileSync(
		configFile,
		JSON.stringify({
			bibPath: "Obsidian plugins/References/My Library.json",
			exportPath: "References",
			exportTitle: "@{{citeKey}}",
			multipleFieldsDivider: ",",
		}),
		"utf8",
	);

	const initialBib = {
		collections: {
			COL_PARENT: {
				key: "COL_PARENT",
				name: "Machine Learning",
				parent: "",
				items: [],
				collections: ["COL_CHILD"],
			},
			COL_CHILD: {
				key: "COL_CHILD",
				name: "Transformers",
				parent: "COL_PARENT",
				items: ["ITEM1"],
				collections: [],
			},
		},
		items: [
			{
				itemKey: "ITEM1",
				citationKey: "vaswani2017attention",
				itemType: "conferencePaper",
				title: "Attention Is All You Need",
				creators: [
					{ creatorType: "author", firstName: "Ashish", lastName: "Vaswani" },
					{ creatorType: "author", firstName: "Noam", lastName: "Shazeer" },
				],
				date: "2017-06-12",
				dateAdded: "2026-01-10T10:00:00Z",
				dateModified: "2026-01-11T10:00:00Z",
				publicationTitle: "NeurIPS",
				DOI: "10.48550/arXiv.1706.03762",
				url: "https://arxiv.org/abs/1706.03762",
				abstractNote: "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.",
				select: "zotero://select/library/items/ITEM1",
				tags: [{ tag: "transformer" }, { tag: "nlp" }],
				attachments: [
					{
						title: "Full Text PDF",
						path: "/tmp/vaswani2017.pdf",
						contentType: "application/pdf",
						select: "zotero://select/library/items/ATT1",
					},
				],
				notes: [
					{
						key: "NOTE1",
						dateModified: "2026-01-11T10:00:00Z",
						tags: ["key-finding"],
						note: "<h1>Key Idea</h1><p>Self-attention replaces recurrence with <strong>parallel</strong> computation.</p>",
					},
				],
			},
			{
				itemKey: "ITEM2",
				citationKey: "lewis2020rag",
				itemType: "conferencePaper",
				title: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
				creators: [
					{ creatorType: "author", firstName: "Patrick", lastName: "Lewis" },
				],
				date: "2020-05-22",
				dateAdded: "2026-02-01T10:00:00Z",
				dateModified: "2026-02-01T10:00:00Z",
				publicationTitle: "NeurIPS",
				abstractNote: "RAG combines pre-trained parametric and non-parametric memory for language generation.",
				select: "zotero://select/library/items/ITEM2",
				tags: [{ tag: "rag" }, { tag: "nlp" }],
				attachments: [],
				notes: [],
			},
		],
	};

	fs.writeFileSync(bibFile, JSON.stringify(initialBib, null, 2), "utf8");
	fs.writeFileSync(
		path.join(notesDir, "@vaswani2017attention.md"),
		[
			"---",
			"Citation Key: vaswani2017attention",
			"---",
			"# Reading Notes",
			"Scaled dot-product attention uses sqrt(d_k) to stabilize gradients.",
			"Multi-head attention attends to information from different representation subspaces.",
		].join("\n"),
		"utf8",
	);

	return { root, bibFile, configFile, initialBib };
}

class StdioMcpClient {
	constructor(args) {
		this.proc = spawn(process.execPath, [serverPath, ...args], {
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.nextId = 1;
		this.pending = new Map();
		this.buffer = "";
		this.stderr = "";

		this.proc.stdout.setEncoding("utf8");
		this.proc.stdout.on("data", chunk => {
			this.buffer += chunk;
			while (true) {
				const idx = this.buffer.indexOf("\n");
				if (idx === -1) break;
				const line = this.buffer.slice(0, idx).trim();
				this.buffer = this.buffer.slice(idx + 1);
				if (!line) continue;
				const msg = JSON.parse(line);
				const resolver = this.pending.get(msg.id);
				if (resolver) {
					this.pending.delete(msg.id);
					resolver(msg);
				}
			}
		});

		this.proc.stderr.setEncoding("utf8");
		this.proc.stderr.on("data", chunk => {
			this.stderr += chunk;
		});
	}

	request(method, params) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`Timeout waiting for ${method} (stderr: ${this.stderr})`));
			}, 5000);
			this.pending.set(id, msg => {
				clearTimeout(timer);
				resolve(msg);
			});
			this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
		});
	}

	notify(method, params) {
		this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
	}

	close() {
		this.proc.stdin.end();
		this.proc.kill();
	}
}

async function run() {
	assert.ok(fs.existsSync(serverPath), "mcp-server.cjs must be built before running MCP tests");

	const helpOut = execFileSync(process.execPath, [serverPath, "--help"], { encoding: "utf8" });
	assert.match(helpOut, /Zotero Lib View MCP Server/);

	const versionOut = execFileSync(process.execPath, [serverPath, "--version"], { encoding: "utf8" }).trim();
	const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "manifest.json"), "utf8"));
	assert.equal(versionOut, manifest.version);

	const fixture = createFixtureVault();
	const client = new StdioMcpClient(["--vault", fixture.root, "--config", fixture.configFile]);

	try {
		const init = await client.request("initialize", {
			protocolVersion: "2025-03-26",
			capabilities: {},
			clientInfo: { name: "test-client", version: "1.0.0" },
		});
		assert.equal(init.result.protocolVersion, "2025-03-26");
		assert.equal(init.result.serverInfo.name, "zotero-lib-view-mcp");
		client.notify("notifications/initialized", {});

		const ping = await client.request("ping", {});
		assert.deepEqual(ping.result, {});

		const toolsRes = await client.request("tools/list", {});
		const toolNames = toolsRes.result.tools.map(t => t.name);
		assert.deepEqual(toolNames, [
			"get_library_overview",
			"list_collections_and_tags",
			"search_references",
			"get_reference_detail",
			"get_literature_note",
			"search_literature_notes",
		]);

		const overviewRes = await client.request("tools/call", {
			name: "get_library_overview",
			arguments: {},
		});
		const overview = JSON.parse(overviewRes.result.content[0].text);
		assert.equal(overview.totalReferences, 2);
		assert.equal(overview.referencesWithNotes, 1);
		assert.deepEqual(overview.yearRange, { min: 2017, max: 2020 });

		const searchRes = await client.request("tools/call", {
			name: "search_references",
			arguments: { query: "attention", collection: "Machine Learning", hasNote: true },
		});
		const searchData = JSON.parse(searchRes.result.content[0].text);
		assert.equal(searchData.total, 1);
		assert.equal(searchData.items[0].citeKey, "vaswani2017attention");

		const detailRes = await client.request("tools/call", {
			name: "get_reference_detail",
			arguments: { citeKey: "@vaswani2017attention" },
		});
		const detail = JSON.parse(detailRes.result.content[0].text);
		assert.equal(detail.citeKey, "vaswani2017attention");
		assert.match(detail.zoteroNotes[0].markdown, /# Key Idea/);
		assert.match(detail.zoteroNotes[0].markdown, /\*\*parallel\*\*/);
		assert.equal(detail.pdfLink, "zotero://open-pdf/library/items/ATT1");

		const noteRes = await client.request("tools/call", {
			name: "get_literature_note",
			arguments: { citeKey: "vaswani2017attention" },
		});
		const note = JSON.parse(noteRes.result.content[0].text);
		assert.equal(note.notePath, "References/@vaswani2017attention.md");
		assert.match(note.content, /Scaled dot-product attention/);

		const noteSearchRes = await client.request("tools/call", {
			name: "search_literature_notes",
			arguments: { query: "dot-product gradients" },
		});
		const noteSearch = JSON.parse(noteSearchRes.result.content[0].text);
		assert.equal(noteSearch.totalMatches, 1);
		assert.equal(noteSearch.hits[0].citeKey, "vaswani2017attention");

		const missingRes = await client.request("tools/call", {
			name: "get_reference_detail",
			arguments: { citeKey: "nonexistent2099" },
		});
		assert.equal(missingRes.result.isError, true);

		const resourcesList = await client.request("resources/list", {});
		assert.equal(resourcesList.result.resources.length, 3);
		const readOverview = await client.request("resources/read", {
			uri: "zotero://library/overview",
		});
		assert.equal(JSON.parse(readOverview.result.contents[0].text).totalReferences, 2);

		// Verify hot-reload when Better BibTeX JSON updates on disk
		const updatedBib = structuredClone(fixture.initialBib);
		updatedBib.items.push({
			itemKey: "ITEM3",
			citationKey: "brown2020gpt3",
			itemType: "conferencePaper",
			title: "Language Models are Few-Shot Learners",
			creators: [{ creatorType: "author", firstName: "Tom", lastName: "Brown" }],
			date: "2020",
			dateAdded: "2026-03-01T10:00:00Z",
			dateModified: "2026-03-01T10:00:00Z",
			publicationTitle: "NeurIPS",
			tags: [{ tag: "llm" }],
			attachments: [],
			notes: [],
		});
		fs.writeFileSync(fixture.bibFile, JSON.stringify(updatedBib, null, 2), "utf8");
		const futureTime = new Date(Date.now() + 2000);
		fs.utimesSync(fixture.bibFile, futureTime, futureTime);

		const reloadedOverviewRes = await client.request("tools/call", {
			name: "get_library_overview",
			arguments: {},
		});
		assert.equal(JSON.parse(reloadedOverviewRes.result.content[0].text).totalReferences, 3);
	} finally {
		client.close();
		fs.rmSync(fixture.root, { recursive: true, force: true });
	}

	console.log("Passed: MCP stdio handshake, tools, resources, error handling, and hot reload.");
}

run().catch(error => {
	console.error(error);
	process.exit(1);
});
