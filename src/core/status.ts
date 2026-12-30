import type {
    FolderRecord,
    FolderSettings,
    GroupRef,
    GroupScope,
    GroupView,
    PatternStatus,
    PatternView,
} from "../types";
import { getAllRefs, getEntries, isSameRef } from "./plan";

/** When folders disagree about a shared pattern, the first status in this list is shown. */
const STATUS_PRIORITY: readonly PatternStatus[] = [
    "missing",
    "hidden",
    "hiddenElsewhere",
    "conditional",
    "shown",
    "disabled",
];

function getStatus(settings: FolderSettings, pattern: string, isActive: boolean): PatternStatus {
    const excludes = settings.filesExclude ?? {};
    if (!Object.hasOwn(excludes, pattern) || excludes[pattern] === false) {
        return isActive ? "missing" : "shown";
    }
    if (excludes[pattern] !== true) {
        return "conditional";
    }
    return isActive ? "hidden" : "hiddenElsewhere";
}

function describeGroup(
    scope: GroupScope,
    ref: GroupRef,
    settings: FolderSettings,
    record: FolderRecord,
    userExcludes: Readonly<Record<string, unknown>>,
): GroupView {
    const isActive = record.active.some((other) => isSameRef(other, ref));
    const patterns = (getEntries(settings, ref) ?? []).map(
        ({ pattern, isDisabled }): PatternView => ({
            pattern,
            status: isDisabled ? "disabled" : getStatus(settings, pattern, isActive),
            isHiddenByUserSettings:
                Object.hasOwn(userExcludes, pattern) && userExcludes[pattern] === true,
        }),
    );
    return {
        target: { scope, name: ref.name },
        patterns,
        isHidden: isActive,
        isInSync: true,
    };
}

export function describeFolder(
    folderUri: string,
    settings: FolderSettings,
    record: FolderRecord,
    userExcludes: Readonly<Record<string, unknown>>,
): { readonly groups: GroupView[]; readonly shared: GroupView[] } {
    const describe = (ref: GroupRef): GroupView =>
        describeGroup(
            ref.kind === "shared" ? { kind: "shared" } : { kind: "folder", folderUri },
            ref,
            settings,
            record,
            userExcludes,
        );
    const refs = getAllRefs(settings);
    return {
        groups: refs.filter(({ kind }) => kind === "folder").map(describe),
        shared: refs.filter(({ kind }) => kind === "shared").map(describe),
    };
}

function mergePatterns(views: readonly GroupView[]): PatternView[] {
    const merged = new Map<string, PatternView>();
    for (const view of views.flatMap(({ patterns }) => patterns)) {
        const other = merged.get(view.pattern);
        const isMoreUrgent =
            other === undefined ||
            STATUS_PRIORITY.indexOf(view.status) < STATUS_PRIORITY.indexOf(other.status);
        if (isMoreUrgent) {
            merged.set(view.pattern, view);
        }
    }
    return [...merged.values()];
}

/** Combines the shared groups of every folder into one view per group name. */
export function mergeShared(perFolder: readonly (readonly GroupView[])[]): GroupView[] {
    const byName = new Map<string, GroupView[]>();
    for (const view of perFolder.flat()) {
        byName.set(view.target.name, [...(byName.get(view.target.name) ?? []), view]);
    }
    return [...byName].map(([name, views]) => {
        const patterns = mergePatterns(views);
        const isHidden = views.some((view) => view.isHidden);
        const disabled = new Set(
            patterns.filter(({ status }) => status === "disabled").map(({ pattern }) => pattern),
        );
        return {
            target: { scope: { kind: "shared" }, name },
            patterns,
            isHidden,
            isInSync:
                views.length === perFolder.length &&
                views.every(
                    (view) =>
                        view.isHidden === isHidden &&
                        view.patterns.length === patterns.length &&
                        view.patterns.every(
                            ({ pattern, status }) =>
                                (status === "disabled") === disabled.has(pattern),
                        ),
                ),
        };
    });
}
