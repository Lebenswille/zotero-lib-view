import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";
import manifest from "../../manifest.json";
import { isRecord } from "../bib-data";
import { formatCliHelp, parseCliArgs, resolveRuntimeConfig } from "./config";
import { ZoteroLibraryService } from "./library-service";
import { attachStdioTransport, ZoteroMcpServer } from "./server";

function resolveServerVersion(scriptDir: string): string {
	const manifestPath = path.join(scriptDir, "manifest.json");
	try {
		if (fs.existsSync(manifestPath)) {
			const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
			if (isRecord(parsed) && typeof parsed.version === "string" && parsed.version.trim() !== "") {
				return parsed.version.trim();
			}
		}
	} catch {
		// Fall back to bundled manifest version when manifest.json is unavailable.
	}
	return manifest.version;
}

function main(): void {
	let parsedArgs;
	try {
		parsedArgs = parseCliArgs(process.argv.slice(2));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stderr.write(`Error: ${message}\n\n${formatCliHelp()}\n`);
		process.exitCode = 1;
		return;
	}

	if (parsedArgs.help) {
		process.stdout.write(`${formatCliHelp()}\n`);
		return;
	}

	const scriptDir = process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : process.cwd();
	const serverVersion = resolveServerVersion(scriptDir);

	if (parsedArgs.version) {
		process.stdout.write(`${serverVersion}\n`);
		return;
	}

	let config;
	try {
		config = resolveRuntimeConfig({
			args: parsedArgs,
			env: process.env,
			scriptDir,
			cwd: process.cwd(),
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stderr.write(`Configuration error: ${message}\n`);
		process.exitCode = 1;
		return;
	}

	const service = new ZoteroLibraryService(config);
	const server = new ZoteroMcpServer(service, serverVersion);
	attachStdioTransport(server, process.stdin, process.stdout);
	process.stdin.resume();
}

main();
