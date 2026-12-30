/**
 * Reading and editing one folder's `.vscode/settings.json` as text.
 *
 * Pure logic: no `vscode` import. Uses `jsonc-parser` so comments, trailing commas, key order,
 * indentation and line endings all survive an edit. Setting names such as
 * `toggleExplorerFiles.groups` and `files.exclude` are single path segments (flat dotted keys),
 * and group names and patterns that contain dots are single segments too.
 */

import {
    applyEdits,
    findNodeAtLocation,
    type FormattingOptions,
    modify,
    type Node,
    parse,
    type ParseError,
    parseTree,
} from "jsonc-parser";

import {
    type FolderSettings,
    type GroupEntry,
    type GroupMap,
    SETTING_FILES_EXCLUDE,
    SETTING_GROUPS,
    SETTING_SHARED_GROUPS,
    type SettingsChange,
} from "../types";
import { insertPropertyLine, removePropertyLine } from "./json-lines";

/** Thrown when the settings file cannot be read: broken JSON or a non-object root. */
export class SettingsParseError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "SettingsParseError";
    }
}

/** Reads the parts of the settings file the extension cares about. */
export function parseSettings(text: string): FolderSettings {
    if (text.trim() === "") {
        return {
            groups: extractGroupMap(undefined),
            sharedGroups: extractGroupMap(undefined),
            filesExclude: undefined,
        };
    }
    const errors: ParseError[] = [];
    const root: unknown = parse(text, errors, { allowTrailingComma: true });
    if (errors.length > 0) {
        throw new SettingsParseError("Settings file is not valid JSON.");
    }
    if (!isRecord(root)) {
        throw new SettingsParseError("Settings file must contain a JSON object.");
    }
    for (const name of [SETTING_FILES_EXCLUDE, SETTING_GROUPS, SETTING_SHARED_GROUPS]) {
        if (Object.hasOwn(root, name) && !isRecord(root[name])) {
            throw new SettingsParseError(`"${name}" must be a JSON object.`);
        }
    }
    const filesExcludeValue = root[SETTING_FILES_EXCLUDE];
    return {
        groups: extractGroupMap(root[SETTING_GROUPS]),
        sharedGroups: extractGroupMap(root[SETTING_SHARED_GROUPS]),
        filesExclude: isRecord(filesExcludeValue) ? { ...filesExcludeValue } : undefined,
    };
}

/**
 * Applies edits to the settings text key by key so every comment, other key and the ordering
 * survive. Existing files keep their indentation and line endings; a new (empty or blank) file is
 * written with 4-space indentation and a trailing newline.
 */
export function applyChanges(text: string, changes: readonly SettingsChange[]): string {
    if (changes.length === 0) {
        return text;
    }
    const isNew = text.trim() === "";
    let current = isNew ? "{}" : text;
    const formatting = isNew
        ? { tabSize: 4, insertSpaces: true, eol: "\n" }
        : detectFormatting(text);
    for (const change of changes) {
        current = applyChange(current, change, formatting);
    }
    return isNew && !current.endsWith("\n") ? `${current}\n` : current;
}

function getKeys(object: Node): string[] {
    return (object.children ?? []).map((property) => String(property.children?.[0]?.value));
}

/** Where a new key goes: `files.exclude` in alphabetical order, otherwise as asked or last. */
function getInsertionIndex(change: SettingsChange, siblings: readonly string[]): number {
    const [setting, key] = change.path;
    if (setting !== SETTING_FILES_EXCLUDE || key === undefined) {
        return change.index ?? siblings.length;
    }
    const next = siblings.findIndex((other) => other > key);
    return next === -1 ? siblings.length : next;
}

function applyChange(text: string, change: SettingsChange, formatting: FormattingOptions): string {
    return (
        applyLineChange(text, change, formatting) ??
        applyEdits(
            text,
            modify(text, [...change.path], change.value, {
                formattingOptions: formatting,
                getInsertionIndex: (siblings) => getInsertionIndex(change, siblings),
            }),
        )
    );
}

/** Adds or removes the change as whole lines, or returns undefined when that is not possible. */
function applyLineChange(
    text: string,
    { path, value, ...change }: SettingsChange,
    formatting: FormattingOptions,
): string | undefined {
    const root = parseTree(text, [], { allowTrailingComma: true });
    const [setting, key] = path;
    if (root === undefined || setting === undefined) {
        return undefined;
    }
    const nested = key === undefined ? undefined : findNodeAtLocation(root, [setting]);
    if (key !== undefined && nested === undefined) {
        // The setting itself is new, so add it with the key inside.
        const isRemoval = value === undefined;
        return isRemoval
            ? undefined
            : applyLineChange(text, { path: [setting], value: { [key]: value } }, formatting);
    }
    const object = nested ?? root;
    const name = key ?? setting;
    const keys = getKeys(object);
    const position = keys.indexOf(name);
    if (value === undefined) {
        return removePropertyLine(text, object, position);
    }
    if (position !== -1) {
        return undefined;
    }
    const index = getInsertionIndex({ path, value, ...change }, keys);
    return insertPropertyLine(text, object, { key: name, value, index }, formatting);
}

/** Detects the file's indentation and end-of-line so inserted keys match. */
function detectFormatting(text: string): FormattingOptions {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    let tabSize = 4;
    let insertSpaces = true;
    for (const line of text.split(/\r?\n/)) {
        const indent = /^[ \t]+/.exec(line)?.[0];
        if (indent === undefined || indent.length === 0) {
            continue;
        }
        insertSpaces = !indent.startsWith("\t");
        tabSize = indent.length;
        break;
    }
    return { tabSize, insertSpaces, eol };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Keeps only groups whose value is a list of valid entries. Null-prototype. */
function extractGroupMap(value: unknown): GroupMap {
    const result = Object.create(null) as Record<string, readonly GroupEntry[]>;
    for (const [name, items] of Object.entries(isRecord(value) ? value : {})) {
        const entries = Array.isArray(items) ? items.map(parseEntry) : [undefined];
        if (entries.every((entry) => entry !== undefined)) {
            result[name] = entries;
        }
    }
    return result;
}

function parseEntry(value: unknown): GroupEntry | undefined {
    if (typeof value === "string") {
        return { pattern: value, isDisabled: false };
    }
    return isRecord(value) && typeof value.pattern === "string"
        ? { pattern: value.pattern, isDisabled: value.enabled === false }
        : undefined;
}

/** The setting's form of a group: plain strings, and objects only for disabled patterns. */
export function serializeEntries(entries: readonly GroupEntry[]): unknown[] {
    return entries.map(({ pattern, isDisabled }) =>
        isDisabled ? { pattern, enabled: false } : pattern,
    );
}
