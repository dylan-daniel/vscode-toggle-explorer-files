import { describe, expect, it } from "vitest";

import type { GroupScope, GroupView, PatternStatus } from "../../../src/types";
import {
    describeGroupRow,
    getCheckboxTooltip,
    getGroupContext,
    getPatternTooltip,
    sortPatterns,
} from "../../../src/ui/presentation";

const folder: GroupScope = { kind: "folder", folderUri: "file:///a" };

function createGroup(statuses: PatternStatus[], changes: Partial<GroupView> = {}): GroupView {
    return {
        target: { scope: folder, name: "Tests" },
        patterns: statuses.map((status, index) => ({
            pattern: `p${String(index)}`,
            status,
            isHiddenByUserSettings: false,
        })),
        isHidden: false,
        isInSync: true,
        ...changes,
    };
}

describe("group rows", () => {
    it("say nothing when nothing needs attention", () => {
        expect(describeGroupRow(createGroup(["hidden"]), false)).toBe("");
    });

    it("list everything that needs attention", () => {
        const group = createGroup(["hidden", "missing"], {
            target: { scope: { kind: "shared" }, name: "Tests" },
            isInSync: false,
        });
        expect(describeGroupRow(group, false)).toBe("shared, not in sync, partly applied");
        expect(describeGroupRow(group, true)).not.toContain("shared");
        expect(getGroupContext(group)).toBe("group.unsynced");
    });

    it("say what a click on the checkbox does", () => {
        expect(getCheckboxTooltip(createGroup([], { isHidden: true }))).toMatch(/^Show/);
        expect(getCheckboxTooltip(createGroup([]))).toMatch(/^Hide/);
    });
});

describe("pattern rows", () => {
    it("are sorted alphabetically without changing the group", () => {
        const patterns = ["src/b10", "docs", "src/b2", "Build", "**/dist", "assets"].map(
            (pattern) => ({ pattern, status: "shown", isHiddenByUserSettings: false }) as const,
        );
        const before = [...patterns];
        expect(sortPatterns(patterns).map(({ pattern }) => pattern)).toEqual([
            "**/dist",
            "assets",
            "Build",
            "docs",
            "src/b2",
            "src/b10",
        ]);
        expect(patterns).toEqual(before);
    });

    it("explain exceptions", () => {
        const view = { pattern: "!a", status: "hidden", isHiddenByUserSettings: false } as const;
        expect(getPatternTooltip(view)).toContain("Exception");
        expect(getPatternTooltip({ ...view, pattern: "a" })).not.toContain("Exception");
    });
});
