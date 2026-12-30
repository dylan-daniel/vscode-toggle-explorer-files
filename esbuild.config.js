import process from "node:process";

import { context } from "esbuild";

const isWatch = process.argv.includes("--watch");

const isTests = process.argv.includes("--tests");

const buildContext = await context({
    entryPoints: [isTests ? "test/editor/index.ts" : "src/extension.ts"],
    outfile: isTests ? "dist-test/index.cjs" : "dist/extension.cjs",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["vscode", "mocha"],
    // jsonc-parser only bundles correctly from its ES module build.
    mainFields: ["module", "main"],
    sourcemap: true,
    logLevel: "info",
});

if (isWatch) {
    await buildContext.watch();
} else {
    await buildContext.rebuild();
    await buildContext.dispose();
}
