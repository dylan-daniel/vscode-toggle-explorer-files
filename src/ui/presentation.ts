import type { GroupTarget, GroupView, PatternStatus, PatternView, Snapshot } from "../types";

const STATUS_TEXT: Readonly<Record<PatternStatus, string>> = {
    shown: "Not applied: the group is shown.",
    hidden: "In files.exclude while this group is hidden.",
    hiddenElsewhere: "This group is shown, but another hidden group uses the same pattern.",
    conditional:
        "Has a condition in files.exclude, so Toggle Explorer File Groups leaves it alone.",
    disabled: "Disabled: it stays in the list, but the group does not apply it.",
    missing:
        "Removed from files.exclude, or set to false there, by hand. Hide the group again to put it back.",
};

export function getAllGroups(snapshot: Snapshot): GroupView[] {
    return [...snapshot.shared, ...snapshot.folders.flatMap(({ groups }) => groups)];
}

export function getGroupKey({ scope, name }: GroupTarget): string {
    return JSON.stringify([scope.kind === "folder" ? scope.folderUri : null, name]);
}

const collator = new Intl.Collator(undefined, { numeric: true });

/** The patterns in alphabetical order. Only the panel sorts them; settings.json keeps its order. */
export function sortPatterns(patterns: readonly PatternView[]): PatternView[] {
    return patterns.toSorted((a, b) => collator.compare(a.pattern, b.pattern));
}

export function describeGroupRow(group: GroupView, isMultiRoot: boolean): string {
    const notes = [
        !isMultiRoot && group.target.scope.kind === "shared" ? "shared" : undefined,
        group.isInSync ? undefined : "not in sync",
        group.patterns.some(({ status }) => status === "missing") ? "partly applied" : undefined,
    ];
    return notes.filter((note) => note !== undefined).join(", ");
}

/** Read by menu `when` clauses in package.json. */
export function getGroupContext(group: GroupView): string {
    return group.isInSync ? "group" : "group.unsynced";
}

export function getCheckboxTooltip(group: GroupView): string {
    return group.isHidden
        ? "Show the files and folders of this group"
        : "Hide the files and folders of this group";
}

export function describePatternRow(view: PatternView): string {
    const notes = [
        view.status === "disabled" ? "disabled" : undefined,
        view.isHiddenByUserSettings ? "also hidden by your user settings" : undefined,
    ];
    return notes.filter((note) => note !== undefined).join(", ");
}

export function getPatternTooltip(view: PatternView): string {
    const kind = view.pattern.startsWith("!")
        ? "\nException: matching files and folders stay visible while the group is on, whatever else hides them."
        : "";
    return `${view.pattern}\n${STATUS_TEXT[view.status]}${kind}`;
}
