import * as esbuild from "esbuild";
import { chmod } from "node:fs/promises";
import { builtinModules } from "node:module";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const mcpBuildOptions = {
	absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
	banner: {
		js: "#!/usr/bin/env node\n/* Generated from src/mcp/cli.ts. See the repository for source. */",
	},
	entryPoints: ["src/mcp/cli.ts"],
	bundle: true,
	platform: "node",
	external: [...builtinModules, ...builtinModules.map(name => `node:${name}`)],
	format: "cjs",
	target: "node20",
	treeShaking: true,
	outfile: "mcp-server.cjs",
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await esbuild.build(mcpBuildOptions);
	await chmod(new URL("./mcp-server.cjs", import.meta.url), 0o755);
}
