import assert from "node:assert/strict";

import { extensions, FileSystemError, Uri, workspace, type WorkspaceFolder } from "vscode";

import type { GroupService, GroupTarget, GroupView } from "../../src/types";

export const EXTENSION_ID = "dylan-daniel.toggle-explorer-files";

export async function getService(): Promise<GroupService> {
    const extension = extensions.getExtension<GroupService>(EXTENSION_ID);
    assert.ok(extension, "extension is installed");
    return extension.activate();
}

export function getFolder(index: number): WorkspaceFolder {
    const folder = workspace.workspaceFolders?.[index];
    assert.ok(folder, `folder ${String(index)} is open`);
    return folder;
}

export function inFolder(index: number, name: string): GroupTarget {
    return { scope: { kind: "folder", folderUri: getFolder(index).uri.toString() }, name };
}

export function getSettingsUri(index: number): Uri {
    return Uri.joinPath(getFolder(index).uri, ".vscode/settings.json");
}

export async function readSettings(index: number): Promise<string | undefined> {
    try {
        return new TextDecoder().decode(await workspace.fs.readFile(getSettingsUri(index)));
    } catch (error) {
        assert.ok(error instanceof FileSystemError);
        return undefined;
    }
}

export function writeSettings(index: number, text: string): Thenable<void> {
    return workspace.fs.writeFile(getSettingsUri(index), new TextEncoder().encode(text));
}

export function findGroup(service: GroupService, target: GroupTarget): GroupView | undefined {
    const { folders, shared } = service.getSnapshot();
    const { scope } = target;
    const groups =
        scope.kind === "shared"
            ? shared
            : folders.find(({ folderUri }) => folderUri === scope.folderUri)?.groups;
    return groups?.find((group) => group.target.name === target.name);
}

/** Retries until the check passes: VS Code notices file changes with a delay. */
export async function eventually(check: () => void | Promise<void>): Promise<void> {
    const deadline = Date.now() + 10_000;
    for (;;) {
        try {
            await check();
            return;
        } catch (error) {
            if (Date.now() > deadline) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }
}

/** The project files VS Code itself still shows with the `files.exclude` now in effect. */
export async function getVisibleFiles(): Promise<string[]> {
    const uris = await workspace.findFiles("**/*.{ts,js}");
    return uris.map((uri) => workspace.asRelativePath(uri)).sort();
}
