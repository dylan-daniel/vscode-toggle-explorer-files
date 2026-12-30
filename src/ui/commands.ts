import { commands, type Disposable, Uri, window, workspace } from "vscode";

import { escapePath } from "../core/pattern";
import type { GroupScope, GroupService, GroupTarget } from "../types";
import type { TreeNode } from "./group-tree";
import {
    addPatternsUntilClosed,
    askEditedPattern,
    askGroup,
    askGroupName,
    askScope,
} from "./prompts";

type GroupNode = Extract<TreeNode, { type: "group" }>;
type AddNode = Extract<TreeNode, { type: "add" }>;
type PatternNode = Extract<TreeNode, { type: "pattern" }>;

/** Runs an action and shows its error, if any. Resolves to whether it succeeded. */
export async function runAction(action: () => Promise<void>): Promise<boolean> {
    try {
        await action();
        return true;
    } catch (error) {
        void window.showErrorMessage(error instanceof Error ? error.message : String(error));
        return false;
    }
}

function getNodeScope(node: TreeNode | undefined): GroupScope | undefined {
    if (node?.type === "shared") {
        return { kind: "shared" };
    }
    return node?.type === "folder"
        ? { kind: "folder", folderUri: node.folder.folderUri }
        : undefined;
}

async function createGroup(service: GroupService, node?: TreeNode): Promise<void> {
    const scope = getNodeScope(node) ?? (await askScope(service));
    const name = scope && (await askGroupName(service, scope));
    if (scope === undefined || name === undefined) {
        return;
    }
    const target: GroupTarget = { scope, name };
    await service.createGroup(target, []);
    await addPatternsUntilClosed(service, target);
}

async function editPattern(service: GroupService, { group, view }: PatternNode): Promise<void> {
    const pattern = await askEditedPattern(view.pattern);
    if (pattern !== undefined && pattern !== view.pattern) {
        await service.replacePattern(group.target, view.pattern, pattern);
    }
}

async function renameGroup(service: GroupService, { group }: GroupNode): Promise<void> {
    const { scope, name } = group.target;
    const newName = await askGroupName(service, scope, name);
    if (newName !== undefined) {
        await service.renameGroup(group.target, newName);
    }
}

async function deleteGroup(service: GroupService, { group }: GroupNode): Promise<void> {
    const answer = await window.showWarningMessage(
        `Delete the group "${group.target.name}"?`,
        {
            modal: true,
            detail: "The files and folders it hides become visible again. Nothing is deleted from disk.",
        },
        "Delete",
    );
    if (answer === "Delete") {
        await service.deleteGroup(group.target);
    }
}

async function addToGroup(service: GroupService, uris: readonly Uri[]): Promise<void> {
    const items = uris.flatMap((uri) => {
        const folder = workspace.getWorkspaceFolder(uri);
        const path = folder && workspace.asRelativePath(uri, false);
        // A workspace folder itself cannot be hidden.
        return folder === undefined || path === undefined || folder.uri.path === uri.path
            ? []
            : [{ folderUri: folder.uri.toString(), pattern: escapePath(path) }];
    });
    const [first] = items;
    if (first === undefined) {
        return;
    }
    // Items from several folders only fit a group that covers them all.
    const isOneFolder = items.every(({ folderUri }) => folderUri === first.folderUri);
    const choice = await askGroup(service, isOneFolder ? first.folderUri : undefined);
    if (choice === undefined) {
        return;
    }
    const patterns = [...new Set(items.map(({ pattern }) => pattern))];
    if (choice !== "new") {
        await service.addPatterns(choice, patterns);
        return;
    }
    const scope: GroupScope | undefined = isOneFolder
        ? await askScope(service, first.folderUri)
        : { kind: "shared" };
    const name = scope && (await askGroupName(service, scope));
    if (scope !== undefined && name !== undefined) {
        const target: GroupTarget = { scope, name };
        await service.createGroup(target, patterns);
    }
}

export function registerCommands(service: GroupService): Disposable[] {
    const register = (name: string, action: (...args: never[]) => Promise<void>): Disposable =>
        commands.registerCommand(`toggleExplorerFiles.${name}`, (...args: never[]) =>
            runAction(() => action(...args)),
        );
    return [
        register("newGroup", (node?: TreeNode) => createGroup(service, node)),
        register("hideAll", () => service.hideAll()),
        register("showAll", () => service.showAll()),
        register("addPattern", ({ group }: GroupNode | AddNode) =>
            addPatternsUntilClosed(service, group.target),
        ),
        register("renameGroup", (node: GroupNode) => renameGroup(service, node)),
        register("deleteGroup", (node: GroupNode) => deleteGroup(service, node)),
        register("editPattern", (node: PatternNode) => editPattern(service, node)),
        register("removePattern", ({ group, view }: PatternNode) =>
            service.removePattern(group.target, view.pattern),
        ),
        register("disablePattern", ({ group, view }: PatternNode) =>
            service.setPatternDisabled(group.target, view.pattern, true),
        ),
        register("enablePattern", ({ group, view }: PatternNode) =>
            service.setPatternDisabled(group.target, view.pattern, false),
        ),
        register("syncGroup", ({ group }: GroupNode) => service.syncSharedGroup(group.target)),
        register("addToGroup", (uri?: Uri, selection?: readonly Uri[]) =>
            addToGroup(service, selection ?? (uri === undefined ? [] : [uri])),
        ),
        register("openSettings", async (folderUri: string) => {
            await window.showTextDocument(service.getSettingsUri(folderUri));
        }),
    ];
}
