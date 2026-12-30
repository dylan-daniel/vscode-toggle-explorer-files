import { describe, expect, it } from "vitest";

import { EMPTY_RECORD } from "../../../src/core/plan";
import { parseSettings } from "../../../src/core/settings-text";
import { describeFolder, mergeShared } from "../../../src/core/status";
import type { FolderRecord, GroupView } from "../../../src/types";

const settings = parseSettings(
    JSON.stringify({
        "toggleExplorerFiles.groups": {
            A: ["x", "y"],
            B: ["x"],
            C: ["when"],
            D: ["off", "none"],
            E: [{ pattern: "x", enabled: false }],
        },
        "files.exclude": { x: true, y: false, when: { when: "$(basename).ts" }, off: false },
    }),
);
const record: FolderRecord = { ...EMPTY_RECORD, active: [{ kind: "folder", name: "A" }] };

function summarize(groups: readonly GroupView[]) {
    return groups.map((group) => [
        group.target.name,
        group.isHidden,
        group.patterns.map(({ status }) => status),
    ]);
}

describe("describeFolder", () => {
    it("tells every status apart", () => {
        expect(summarize(describeFolder("f", settings, record, {}).groups)).toEqual([
            ["A", true, ["hidden", "missing"]],
            ["B", false, ["hiddenElsewhere"]],
            ["C", false, ["conditional"]],
            ["D", false, ["shown", "shown"]],
            ["E", false, ["disabled"]],
        ]);
    });

    it("marks patterns the user's own settings hide", () => {
        const { groups } = describeFolder("f", settings, record, { y: true, x: false });
        expect(groups[0]?.patterns.map((item) => item.isHiddenByUserSettings)).toEqual([
            false,
            true,
        ]);
    });
});

describe("mergeShared", () => {
    const view = (patterns: string[], isHidden = false): GroupView => ({
        target: { scope: { kind: "shared" }, name: "S" },
        patterns: patterns.map((pattern) => ({
            pattern,
            status: isHidden ? "hidden" : "shown",
            isHiddenByUserSettings: false,
        })),
        isHidden,
        isInSync: true,
    });

    it("is in sync when every folder agrees", () => {
        const [merged] = mergeShared([[view(["a", "b"])], [view(["b", "a"])]]);
        expect(merged).toMatchObject({ isInSync: true, isHidden: false });
    });

    it.each([
        ["patterns differ", [[view(["a"])], [view(["b"])]]],
        ["hidden state differs", [[view(["a"])], [view(["a"], true)]]],
        ["a folder lacks the group", [[view(["a"])], []]],
    ])("is not in sync when %s", (_name, folders) => {
        expect(mergeShared(folders)[0]?.isInSync).toBe(false);
    });

    it("is not in sync when a pattern is disabled in one folder only", () => {
        const on = view(["a"]);
        const off = {
            ...on,
            patterns: on.patterns.map((item) => ({ ...item, status: "disabled" as const })),
        };
        expect(mergeShared([[on], [off]])[0]?.isInSync).toBe(false);
        expect(mergeShared([[off], [off]])[0]?.isInSync).toBe(true);
    });

    it("unites patterns and shows the most urgent status", () => {
        const [merged] = mergeShared([[view(["a", "b"])], [view(["b", "c"], true)]]);
        expect(merged?.patterns.map(({ pattern, status }) => [pattern, status])).toEqual([
            ["a", "shown"],
            ["b", "hidden"],
            ["c", "hidden"],
        ]);
    });
});
