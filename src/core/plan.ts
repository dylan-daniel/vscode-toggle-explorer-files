import {
    type FolderRecord,
    type FolderSettings,
    type GroupKind,
    type GroupRef,
    type Plan,
    SETTING_FILES_EXCLUDE,
    SETTING_GROUPS,
    SETTING_SHARED_GROUPS,
    type SettingsChange,
} from "../types";
import { applyChanges, parseSettings } from "./settings-text";

/** One action on a folder, computed from its current settings and record. */
export type Step = (settings: FolderSettings, record: FolderRecord) => Plan;

export const EMPTY_RECORD: FolderRecord = {
    active: [],
    replaced: [],
    createdFilesExclude: false,
};

const SETTING_BY_KIND: Readonly<Record<GroupKind, string>> = {
    folder: SETTING_GROUPS,
    shared: SETTING_SHARED_GROUPS,
};

export function isSameRef(a: GroupRef, b: GroupRef): boolean {
    return a.kind === b.kind && a.name === b.name;
}

/** The group's patterns, or undefined when the folder does not have the group. */
export function getPatterns(
    settings: FolderSettings,
    ref: GroupRef,
): readonly string[] | undefined {
    const groups = ref.kind === "folder" ? settings.groups : settings.sharedGroups;
    return Object.hasOwn(groups, ref.name) ? groups[ref.name] : undefined;
}

export function getAllRefs(settings: FolderSettings): GroupRef[] {
    return [
        ...Object.keys(settings.groups).map((name): GroupRef => ({ kind: "folder", name })),
        ...Object.keys(settings.sharedGroups).map((name): GroupRef => ({ kind: "shared", name })),
    ];
}

/** Collects the edits of one action while tracking the state they lead to. */
class Draft {
    private readonly changes: SettingsChange[] = [];
    private readonly groups: Readonly<Record<GroupKind, Map<string, readonly string[]>>>;
    private readonly excludes: Map<string, unknown>;
    private hasExcludes: boolean;
    private active: readonly GroupRef[];
    private readonly replaced: Set<string>;
    private createdFilesExclude: boolean;

    constructor(settings: FolderSettings, record: FolderRecord) {
        this.groups = {
            folder: new Map(Object.entries(settings.groups)),
            shared: new Map(Object.entries(settings.sharedGroups)),
        };
        this.excludes = new Map(Object.entries(settings.filesExclude ?? {}));
        this.hasExcludes = settings.filesExclude !== undefined;
        this.active = record.active;
        this.replaced = new Set(record.replaced);
        this.createdFilesExclude = record.createdFilesExclude;
    }

    finish(): Plan {
        return {
            changes: this.changes,
            record: {
                active: this.active,
                replaced: [...this.replaced],
                createdFilesExclude: this.createdFilesExclude,
            },
        };
    }

    patternsOf(ref: GroupRef): readonly string[] {
        return this.groups[ref.kind].get(ref.name) ?? [];
    }

    isActive(ref: GroupRef): boolean {
        return this.active.some((other) => isSameRef(other, ref));
    }

    activate(ref: GroupRef): void {
        if (!this.isActive(ref)) {
            this.active = [...this.active, ref];
        }
    }

    deactivate(ref: GroupRef): void {
        this.active = this.active.filter((other) => !isSameRef(other, ref));
    }

    /** Turns the entry on, remembering a `false`. A condition the user wrote is left alone. */
    exclude(pattern: string): void {
        if (this.excludes.has(pattern) && this.excludes.get(pattern) !== false) {
            return;
        }
        if (this.excludes.get(pattern) === false) {
            this.replaced.add(pattern);
        }
        this.changes.push({ path: [SETTING_FILES_EXCLUDE, pattern], value: true });
        this.excludes.set(pattern, true);
        if (!this.hasExcludes) {
            this.hasExcludes = true;
            this.createdFilesExclude = true;
        }
    }

    /** Turns the entry off again, unless another hidden group uses it. */
    release(pattern: string): void {
        if (this.excludes.get(pattern) !== true || this.isUsedByActiveGroup(pattern)) {
            return;
        }
        if (this.replaced.delete(pattern)) {
            this.changes.push({ path: [SETTING_FILES_EXCLUDE, pattern], value: false });
            this.excludes.set(pattern, false);
            return;
        }
        this.excludes.delete(pattern);
        if (this.excludes.size === 0 && this.createdFilesExclude) {
            this.changes.push({ path: [SETTING_FILES_EXCLUDE], value: undefined });
            this.hasExcludes = false;
            this.createdFilesExclude = false;
        } else {
            this.changes.push({ path: [SETTING_FILES_EXCLUDE, pattern], value: undefined });
        }
    }

    writeGroup(ref: GroupRef, patterns: readonly string[], index?: number): void {
        this.changes.push({
            path: [SETTING_BY_KIND[ref.kind], ref.name],
            value: patterns,
            ...(index === undefined ? {} : { index }),
        });
        this.groups[ref.kind].set(ref.name, patterns);
    }

    removeGroup(ref: GroupRef): void {
        const groups = this.groups[ref.kind];
        if (!groups.delete(ref.name)) {
            return;
        }
        const setting = SETTING_BY_KIND[ref.kind];
        this.changes.push({
            path: groups.size === 0 ? [setting] : [setting, ref.name],
            value: undefined,
        });
    }

    private isUsedByActiveGroup(pattern: string): boolean {
        return this.active.some((ref) => this.patternsOf(ref).includes(pattern));
    }
}

export function planHide(
    settings: FolderSettings,
    record: FolderRecord,
    refs: readonly GroupRef[],
): Plan {
    const draft = new Draft(settings, record);
    for (const ref of refs) {
        draft.activate(ref);
        draft.patternsOf(ref).forEach((pattern) => {
            draft.exclude(pattern);
        });
    }
    return draft.finish();
}

export function planShow(
    settings: FolderSettings,
    record: FolderRecord,
    refs: readonly GroupRef[],
): Plan {
    const draft = new Draft(settings, record);
    // Deactivate all first, so a pattern shared by two of these groups is released.
    refs.forEach((ref) => {
        draft.deactivate(ref);
    });
    for (const pattern of refs.flatMap((ref) => draft.patternsOf(ref))) {
        draft.release(pattern);
    }
    return draft.finish();
}

/** Creates the group or replaces its patterns. A hidden group's entries follow at once. */
export function planSetPatterns(
    settings: FolderSettings,
    record: FolderRecord,
    ref: GroupRef,
    patterns: readonly string[],
): Plan {
    const draft = new Draft(settings, record);
    const before = getPatterns(settings, ref);
    const after = [...new Set(patterns)];
    if (before?.length === after.length && before.every((item, index) => item === after[index])) {
        return draft.finish();
    }
    draft.writeGroup(ref, after);
    if (draft.isActive(ref)) {
        for (const pattern of after.filter((item) => before?.includes(item) !== true)) {
            draft.exclude(pattern);
        }
        for (const pattern of (before ?? []).filter((item) => !after.includes(item))) {
            draft.release(pattern);
        }
    }
    return draft.finish();
}

export function planRename(
    settings: FolderSettings,
    record: FolderRecord,
    ref: GroupRef,
    newName: string,
): Plan {
    const draft = new Draft(settings, record);
    const patterns = getPatterns(settings, ref);
    if (patterns === undefined || ref.name === newName) {
        return draft.finish();
    }
    const renamed: GroupRef = { kind: ref.kind, name: newName };
    const groups = ref.kind === "folder" ? settings.groups : settings.sharedGroups;
    draft.writeGroup(renamed, patterns, Object.keys(groups).indexOf(ref.name));
    if (draft.isActive(ref)) {
        draft.deactivate(ref);
        draft.activate(renamed);
    }
    draft.removeGroup(ref);
    return draft.finish();
}

/** Shows the group's files, then removes the group. */
export function planDelete(settings: FolderSettings, record: FolderRecord, ref: GroupRef): Plan {
    const draft = new Draft(settings, record);
    draft.deactivate(ref);
    draft.patternsOf(ref).forEach((pattern) => {
        draft.release(pattern);
    });
    draft.removeGroup(ref);
    return draft.finish();
}

/**
 * Finds the groups behind entries no hidden group accounts for, such as after cloning a project that
 * was committed with a group hidden. Groups fully in effect come first, larger ones before smaller
 * ones, so a group is not picked only because it has an entry in common with the right one.
 */
function adoptGroups(settings: FolderSettings, active: readonly GroupRef[]): GroupRef[] {
    const excludes = new Map(Object.entries(settings.filesExclude ?? {}));
    const adopted = [...active];
    const explained = new Set(active.flatMap((ref) => getPatterns(settings, ref) ?? []));
    const candidates = getAllRefs(settings)
        .map((ref) => {
            const patterns = getPatterns(settings, ref) ?? [];
            const isComplete = patterns.every((item) => excludes.get(item) === true);
            return { ref, patterns, isComplete };
        })
        .sort(
            (a, b) =>
                Number(b.isComplete) - Number(a.isComplete) ||
                b.patterns.length - a.patterns.length,
        );
    for (const { ref, patterns } of candidates) {
        if (patterns.some((item) => excludes.get(item) === true && !explained.has(item))) {
            adopted.push(ref);
            patterns.forEach((item) => explained.add(item));
        }
    }
    return adopted;
}

/**
 * Brings the record in line with a settings file that may have been edited elsewhere: a group
 * whose entries are all gone or `false` is shown, and one whose entries are there is hidden.
 * Returns the same object when nothing changed.
 */
export function reconcile(settings: FolderSettings, record: FolderRecord): FolderRecord {
    const excludes = new Map(Object.entries(settings.filesExclude ?? {}));
    const remaining = record.active.filter((ref) => {
        const patterns = getPatterns(settings, ref);
        return (
            patterns !== undefined &&
            (patterns.length === 0 ||
                patterns.some((item) => (excludes.get(item) ?? false) !== false))
        );
    });
    const active = adoptGroups(settings, remaining);
    const used = new Set(active.flatMap((ref) => getPatterns(settings, ref) ?? []));
    const next: FolderRecord = {
        active,
        replaced: record.replaced.filter((item) => excludes.get(item) === true && used.has(item)),
        createdFilesExclude: record.createdFilesExclude && settings.filesExclude !== undefined,
    };
    return JSON.stringify(next) === JSON.stringify(record) ? record : next;
}

/** Runs steps in order on a settings text, each one seeing the result of the one before. */
export function runSteps(
    text: string,
    record: FolderRecord,
    steps: readonly Step[],
): { readonly text: string; readonly record: FolderRecord } {
    let current = { text, record };
    for (const step of steps) {
        const plan = step(parseSettings(current.text), current.record);
        current = { text: applyChanges(current.text, plan.changes), record: plan.record };
    }
    return current;
}
