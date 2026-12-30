import type { Event, Uri } from "vscode";

/** Setting names, relative to the root of a folder's `.vscode/settings.json`. */
export const SETTING_GROUPS = "toggleExplorerFiles.groups";
export const SETTING_SHARED_GROUPS = "toggleExplorerFiles.sharedGroups";
export const SETTING_FILES_EXCLUDE = "files.exclude";

export type GroupKind = "folder" | "shared";

/** Names a group inside one folder's settings. */
export interface GroupRef {
    readonly kind: GroupKind;
    readonly name: string;
}

/** One row of a group. A disabled one stays in the list but the group does not apply it. */
export interface GroupEntry {
    readonly pattern: string;
    readonly isDisabled: boolean;
}

export type GroupMap = Readonly<Record<string, readonly GroupEntry[]>>;

/** The parts of one folder's `.vscode/settings.json` the extension reads. */
export interface FolderSettings {
    readonly groups: GroupMap;
    readonly sharedGroups: GroupMap;
    /** Undefined when the file has no `files.exclude` key. */
    readonly filesExclude: Readonly<Record<string, unknown>> | undefined;
}

/** What the extension remembers about one folder, in workspace state. */
export interface FolderRecord {
    /** Groups the user has hidden. */
    readonly active: readonly GroupRef[];
    /** Entries that were `false` before a group turned them on. Showing it puts the `false` back. */
    readonly replaced: readonly string[];
    /** True when the extension added the `files.exclude` object itself. */
    readonly createdFilesExclude: boolean;
}

/** One edit to a settings file. An undefined value removes the key. */
export interface SettingsChange {
    readonly path: readonly string[];
    readonly value: unknown;
    /** Position among the siblings when the key is new. Defaults to last. */
    readonly index?: number;
}

/** The edits for one action and the record that is correct once they are written. */
export interface Plan {
    readonly changes: readonly SettingsChange[];
    readonly record: FolderRecord;
}

/**
 * - `shown`: not in `files.exclude`, or `false` there, and no hidden group wants it on.
 * - `hidden`: in `files.exclude`, and this group is hidden.
 * - `hiddenElsewhere`: this group is shown, but another hidden group added the same entry.
 * - `conditional`: holds a `when` condition the user wrote; the extension leaves it alone.
 * - `disabled`: switched off in its group, which therefore ignores it.
 * - `missing`: its group is hidden, but the entry was removed or set to `false` by hand.
 */
export type PatternStatus =
    "shown" | "hidden" | "hiddenElsewhere" | "conditional" | "disabled" | "missing";

export interface PatternView {
    readonly pattern: string;
    readonly status: PatternStatus;
    /** The user's own (global) settings hold the same pattern as `true`. */
    readonly isHiddenByUserSettings: boolean;
}

/** Where a group lives: in one folder, or shared by every folder of the workspace. */
export type GroupScope =
    { readonly kind: "folder"; readonly folderUri: string } | { readonly kind: "shared" };

export interface GroupTarget {
    readonly scope: GroupScope;
    readonly name: string;
}

export interface GroupView {
    readonly target: GroupTarget;
    readonly patterns: readonly PatternView[];
    readonly isHidden: boolean;
    /** False when a shared group's patterns or hidden state differ between folders. */
    readonly isInSync: boolean;
}

export interface FolderView {
    readonly folderUri: string;
    readonly name: string;
    readonly groups: readonly GroupView[];
    /** Why the settings file cannot be used, for example invalid JSON. */
    readonly problem: string | undefined;
}

export interface Snapshot {
    readonly folders: readonly FolderView[];
    readonly shared: readonly GroupView[];
    readonly isAnyHidden: boolean;
}

/**
 * All group operations. Calls run one at a time and reject with an `Error` whose message can be
 * shown to the user.
 */
export interface GroupService {
    dispose(): void;
    readonly onDidChange: Event<void>;
    getSnapshot(): Snapshot;
    /** Creates a shown group. Rejects when the name is taken in that scope. */
    createGroup(target: GroupTarget, patterns: readonly string[]): Promise<void>;
    /** Adds patterns, enabling those already there; in a hidden group they take effect at once. */
    addPatterns(target: GroupTarget, patterns: readonly string[]): Promise<void>;
    replacePattern(target: GroupTarget, oldPattern: string, newPattern: string): Promise<void>;
    removePattern(target: GroupTarget, pattern: string): Promise<void>;
    setPatternDisabled(target: GroupTarget, pattern: string, isDisabled: boolean): Promise<void>;
    renameGroup(target: GroupTarget, newName: string): Promise<void>;
    /** Shows the group's files, then deletes it. */
    deleteGroup(target: GroupTarget): Promise<void>;
    hideGroup(target: GroupTarget): Promise<void>;
    showGroup(target: GroupTarget): Promise<void>;
    hideAll(): Promise<void>;
    showAll(): Promise<void>;
    /** Writes a shared group's merged patterns and hidden state to every folder. */
    syncSharedGroup(target: GroupTarget): Promise<void>;
    /** The settings file of a folder, whether or not it exists. */
    getSettingsUri(folderUri: string): Uri;
}
