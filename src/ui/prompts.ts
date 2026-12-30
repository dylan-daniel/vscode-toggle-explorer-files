import { type QuickPickItem, window } from "vscode";

import { getPatternProblem } from "../core/pattern";
import type { GroupScope, GroupService, GroupTarget } from "../types";
import { getAllGroups, getGroupKey } from "./presentation";

interface ValuePick<T> extends QuickPickItem {
    readonly value: T;
}

async function pickValue<T>(
    items: readonly ValuePick<T>[],
    placeHolder: string,
): Promise<T | undefined> {
    return (await window.showQuickPick(items, { placeHolder }))?.value;
}

/** Asks where a new group goes, limited to one folder if given. A single choice is not asked. */
export async function askScope(
    service: GroupService,
    onlyFolderUri?: string,
): Promise<GroupScope | undefined> {
    const { folders } = service.getSnapshot();
    const [first, second] = folders;
    if (first === undefined) {
        void window.showInformationMessage(
            "Open a folder first: groups are stored in the project's settings.",
        );
        return undefined;
    }
    if (second === undefined) {
        return { kind: "folder", folderUri: first.folderUri };
    }
    return pickValue<GroupScope>(
        [
            {
                label: "$(root-folder) Shared (all folders)",
                description: "written to every folder",
                value: { kind: "shared" },
            },
            ...folders
                .filter(({ folderUri }) => folderUri === (onlyFolderUri ?? folderUri))
                .map(({ folderUri, name }) => ({
                    label: `$(folder) ${name}`,
                    value: { kind: "folder", folderUri } as const,
                })),
        ],
        "Where should the new group apply?",
    );
}

export async function askGroupName(
    service: GroupService,
    scope: GroupScope,
    current?: string,
): Promise<string | undefined> {
    const taken = new Set(
        getAllGroups(service.getSnapshot()).map(({ target }) => getGroupKey(target)),
    );
    const name = await window.showInputBox({
        title: current === undefined ? "New Group" : "Rename Group",
        prompt: "Group name",
        placeHolder: "Tests",
        ...(current === undefined ? {} : { value: current }),
        validateInput: (text) => {
            const trimmed = text.trim();
            if (trimmed === "") {
                return "Enter a name.";
            }
            return trimmed !== current && taken.has(getGroupKey({ scope, name: trimmed }))
                ? "A group with this name already exists here."
                : undefined;
        },
    });
    return name?.trim();
}

const PATTERN_PROMPT = "Files or folders to hide. Start with ! to keep something visible.";
const PATTERN_EXAMPLE = "**/*.test.ts for files, **/dist for a folder";

export function askEditedPattern(value: string): Thenable<string | undefined> {
    return window.showInputBox({
        title: "Edit Pattern",
        prompt: PATTERN_PROMPT,
        placeHolder: PATTERN_EXAMPLE,
        value,
        validateInput: getPatternProblem,
    });
}

/**
 * Adds one pattern per Enter until the user presses Escape. The box ignores focus changes, so the
 * user can look through the Explorer while it is open.
 */
export function addPatternsUntilClosed(service: GroupService, target: GroupTarget): Promise<void> {
    const box = window.createInputBox();
    box.title = `Add Patterns to "${target.name}"`;
    box.prompt = PATTERN_PROMPT;
    box.placeholder = PATTERN_EXAMPLE;
    box.ignoreFocusOut = true;

    const getProblem = (pattern: string): string | undefined => {
        const group = getAllGroups(service.getSnapshot()).find(
            (item) => getGroupKey(item.target) === getGroupKey(target),
        );
        return group?.patterns.some(
            (item) => item.pattern === pattern && item.status !== "disabled",
        ) === true
            ? "This group already has that pattern."
            : getPatternProblem(pattern);
    };
    const add = async (pattern: string): Promise<void> => {
        // Clear at once, so the next pattern can be typed while this one is saved.
        box.value = "";
        try {
            await service.addPatterns(target, [pattern]);
            box.prompt = `Saved "${pattern}". Type the next one.`;
        } catch (error) {
            box.validationMessage = error instanceof Error ? error.message : String(error);
        }
    };

    return new Promise((resolve) => {
        box.onDidChangeValue((value) => {
            box.validationMessage = value === "" ? undefined : getProblem(value);
        });
        box.onDidAccept(() => {
            const pattern = box.value;
            if (pattern === "") {
                box.hide();
                return;
            }
            box.validationMessage = getProblem(pattern);
            if (box.validationMessage === undefined) {
                void add(pattern);
            }
        });
        box.onDidHide(() => {
            box.dispose();
            resolve();
        });
        box.show();
    });
}

/** Picks an existing group, or "new" to create one. */
export function askGroup(
    service: GroupService,
    folderUri: string | undefined,
): Promise<GroupTarget | "new" | undefined> {
    const { folders, shared } = service.getSnapshot();
    const own = folders.find((folder) => folder.folderUri === folderUri)?.groups ?? [];
    return pickValue<GroupTarget | "new">(
        [
            ...own.map(({ target }) => ({ label: target.name, value: target })),
            ...shared.map(({ target }) => ({
                label: target.name,
                description: "shared",
                value: target,
            })),
            { label: "$(add) New Group...", value: "new" },
        ],
        "Add to which group?",
    );
}
