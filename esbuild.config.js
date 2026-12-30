import process from "node:process";

import { context } from "esbuild";

const isWatch = process.argv.includes("--watch");

const buildContext = await context({
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.cjs",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["vscode"],
    sourcemap: true,
    logLevel: "info",
});

if (isWatch) {
    await buildContext.watch();
} else {
    await buildContext.rebuild();
    await buildContext.dispose();
}
