// Runs the editor tests in two real VS Code windows: one folder, and a multi-root workspace.
// Set VSCODE_PATH to a VS Code executable to use it instead of downloading one.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";

const root = path.resolve(import.meta.dirname, "../..");
const FILES = ["src/a.ts", "src/a.test.ts", "src/keep.test.ts", "src/[id].ts", "dist/out.js"];

/** @param {string} folder */
async function createProject(folder) {
    for (const file of FILES) {
        await mkdir(path.dirname(path.join(folder, file)), { recursive: true });
        await writeFile(path.join(folder, file), "");
    }
}

/**
 * @param {string} vscodeExecutablePath
 * @param {boolean} isMultiRoot
 */
async function runWindow(vscodeExecutablePath, isMultiRoot) {
    const base = await mkdtemp(path.join(tmpdir(), "toggle-explorer-files-"));
    try {
        const names = isMultiRoot ? ["frontend", "backend"] : ["project"];
        await Promise.all(names.map((name) => createProject(path.join(base, name))));
        const workspaceFile = path.join(base, "test.code-workspace");
        await writeFile(
            workspaceFile,
            JSON.stringify({ folders: names.map((name) => ({ path: name })) }),
        );
        await runTests({
            vscodeExecutablePath,
            extensionDevelopmentPath: root,
            extensionTestsPath: path.join(root, "dist-test/index.cjs"),
            launchArgs: [
                isMultiRoot ? workspaceFile : path.join(base, "project"),
                `--user-data-dir=${path.join(base, "user-data")}`,
                `--extensions-dir=${path.join(base, "extensions")}`,
                "--disable-extensions",
                "--disable-workspace-trust",
                "--skip-welcome",
            ],
        });
    } finally {
        await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}

delete process.env.ELECTRON_RUN_AS_NODE;
const executable = process.env.VSCODE_PATH ?? (await downloadAndUnzipVSCode());
await Promise.all([runWindow(executable, false), runWindow(executable, true)]);
