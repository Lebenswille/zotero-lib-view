import * as fs from "node:fs";
import * as path from "node:path";
import { isRecord } from "../bib-data";

export interface McpRuntimeConfig {
	vaultPath: string;
	bibPath: string;
	exportPath: string;
	exportTitle: string;
	multipleFieldsDivider: string;
	nameFormat: string;
	configPath: string | null;
}

export interface ParsedCliArgs {
	vault?: string;
	bib?: string;
	exportPath?: string;
	exportTitle?: string;
	config?: string;
	help: boolean;
	version: boolean;
}

const DEFAULT_BIB_PATH = "My Library.json";
const DEFAULT_EXPORT_PATH = "";
const DEFAULT_EXPORT_TITLE = "@{{citeKey}}";
const DEFAULT_DIVIDER = ",";
const DEFAULT_NAME_FORMAT = "{{firstName}} {{lastName}} ";

export function parseCliArgs(argv: string[]): ParsedCliArgs {
	const result: ParsedCliArgs = {
		help: false,
		version: false,
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--help" || arg === "-h") {
			result.help = true;
			continue;
		}
		if (arg === "--version" || arg === "-v") {
			result.version = true;
			continue;
		}

		const nextValue = (): string => {
			if (i + 1 >= argv.length) {
				throw new Error(`Missing value for option ${arg}`);
			}
			i += 1;
			return argv[i];
		};

		if (arg === "--vault") {
			result.vault = nextValue();
		} else if (arg.startsWith("--vault=")) {
			result.vault = arg.slice("--vault=".length);
		} else if (arg === "--bib") {
			result.bib = nextValue();
		} else if (arg.startsWith("--bib=")) {
			result.bib = arg.slice("--bib=".length);
		} else if (arg === "--export-path") {
			result.exportPath = nextValue();
		} else if (arg.startsWith("--export-path=")) {
			result.exportPath = arg.slice("--export-path=".length);
		} else if (arg === "--export-title") {
			result.exportTitle = nextValue();
		} else if (arg.startsWith("--export-title=")) {
			result.exportTitle = arg.slice("--export-title=".length);
		} else if (arg === "--config") {
			result.config = nextValue();
		} else if (arg.startsWith("--config=")) {
			result.config = arg.slice("--config=".length);
		} else {
			throw new Error(`Unknown option: ${arg}`);
		}
	}

	return result;
}

export function inferVaultPathFromPluginDir(pluginDir: string): string | null {
	const resolved = path.resolve(pluginDir);
	const pluginsDir = path.dirname(resolved);
	const obsidianDir = path.dirname(pluginsDir);
	if (path.basename(pluginsDir) === "plugins" && path.basename(obsidianDir) === ".obsidian") {
		return path.dirname(obsidianDir);
	}
	return null;
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
	const value = record[key];
	return typeof value === "string" ? value : undefined;
}

function readPluginDataJson(configPath: string): Record<string, unknown> {
	const raw = fs.readFileSync(configPath, "utf8");
	const parsed: unknown = JSON.parse(raw);
	if (!isRecord(parsed)) {
		throw new Error(`Expected JSON object in plugin config: ${configPath}`);
	}
	return parsed;
}

function resolveMaybeRelative(baseDir: string, targetPath: string): string {
	if (!targetPath) return baseDir;
	if (path.isAbsolute(targetPath)) return path.normalize(targetPath);
	return path.resolve(baseDir, targetPath);
}

export function resolveRuntimeConfig(options: {
	args: ParsedCliArgs;
	env: NodeJS.ProcessEnv;
	scriptDir: string;
	cwd: string;
}): McpRuntimeConfig {
	const { args, env, scriptDir, cwd } = options;

	const explicitVault = args.vault ?? env.ZOTERO_LIB_VAULT;
	const inferredVault = inferVaultPathFromPluginDir(scriptDir);
	const vaultPath = path.resolve(explicitVault || inferredVault || cwd);

	const explicitConfig = args.config ?? env.ZOTERO_LIB_CONFIG;
	const candidateConfigPaths: string[] = [];
	if (explicitConfig) {
		candidateConfigPaths.push(resolveMaybeRelative(cwd, explicitConfig));
	} else {
		candidateConfigPaths.push(path.join(scriptDir, "data.json"));
		candidateConfigPaths.push(path.join(vaultPath, ".obsidian", "plugins", "zotero-lib-view", "data.json"));
	}

	let configPath: string | null = null;
	let fileConfig: Record<string, unknown> = {};
	for (const candidate of candidateConfigPaths) {
		if (fs.existsSync(candidate)) {
			configPath = candidate;
			fileConfig = readPluginDataJson(candidate);
			break;
		}
	}

	const rawBibPath =
		args.bib ??
		env.ZOTERO_LIB_BIB ??
		readOptionalString(fileConfig, "bibPath") ??
		DEFAULT_BIB_PATH;

	const rawExportPath =
		args.exportPath ??
		env.ZOTERO_LIB_EXPORT_PATH ??
		readOptionalString(fileConfig, "exportPath") ??
		DEFAULT_EXPORT_PATH;

	const exportTitle =
		args.exportTitle ??
		env.ZOTERO_LIB_EXPORT_TITLE ??
		readOptionalString(fileConfig, "exportTitle") ??
		DEFAULT_EXPORT_TITLE;

	const multipleFieldsDivider =
		readOptionalString(fileConfig, "multipleFieldsDivider") ?? DEFAULT_DIVIDER;

	const nameFormat =
		readOptionalString(fileConfig, "nameFormat") ?? DEFAULT_NAME_FORMAT;

	return {
		vaultPath,
		bibPath: resolveMaybeRelative(vaultPath, rawBibPath),
		exportPath: resolveMaybeRelative(vaultPath, rawExportPath),
		exportTitle,
		multipleFieldsDivider,
		nameFormat,
		configPath,
	};
}

export function formatCliHelp(): string {
	return [
		"Zotero Lib View MCP Server (stdio)",
		"",
		"Usage:",
		"  node mcp-server.cjs [options]",
		"",
		"Options:",
		"  --vault <path>         Path to the Obsidian vault root (auto-detected when run inside .obsidian/plugins/zotero-lib-view)",
		"  --bib <path>           Path to Better BibTeX JSON (absolute or relative to vault; defaults to data.json bibPath)",
		"  --export-path <path>   Folder containing Obsidian literature notes (defaults to data.json exportPath)",
		"  --export-title <tpl>   Literature note title template (defaults to data.json exportTitle, e.g. @{{citeKey}})",
		"  --config <path>        Explicit path to plugin data.json",
		"  -v, --version          Print server version",
		"  -h, --help             Show this help message",
		"",
		"Environment variables:",
		"  ZOTERO_LIB_VAULT, ZOTERO_LIB_BIB, ZOTERO_LIB_EXPORT_PATH, ZOTERO_LIB_EXPORT_TITLE, ZOTERO_LIB_CONFIG",
	].join("\n");
}
