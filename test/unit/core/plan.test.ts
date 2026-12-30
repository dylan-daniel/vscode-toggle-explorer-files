import { describe, expect, it } from "vitest";

import {
    EMPTY_RECORD,
    planDelete,
    planHide,
    planRename,
    planSetEntries,
    planShow,
    reconcile,
    runSteps,
    type Step,
} from "../../../src/core/plan";
import { parseSettings } from "../../../src/core/settings-text";
import type { FolderRecord, GroupEntry, GroupRef } from "../../../src/types";

const tests: GroupRef = { kind: "folder", name: "Tests" };
const build: GroupRef = { kind: "folder", name: "Build" };
const shared: GroupRef = { kind: "shared", name: "Tests" };

const entries = (...patterns: string[]): GroupEntry[] =>
    patterns.map((pattern) => ({ pattern, isDisabled: false }));

const hide =
    (...refs: GroupRef[]): Step =>
    (settings, record) =>
        planHide(settings, record, refs);
const show =
    (...refs: GroupRef[]): Step =>
    (settings, record) =>
        planShow(settings, record, refs);

function run(text: string, steps: readonly Step[], record: FolderRecord = EMPTY_RECORD) {
    const result = runSteps(text, record, steps);
    return { ...result, excludes: parseSettings(result.text).filesExclude };
}

const WITH_EXCLUDES = `{
    // my groups
    "toggleExplorerFiles.groups": {
        "Tests": ["**/*.test.ts", "shared"],
        "Build": ["**/dist", "shared"]
    },
    "files.exclude": {
        // mine
        "**/node_modules": true, // keep this
        "**/tmp": false
    },
    "editor.tabSize": 2
}
`;
const WITHOUT_EXCLUDES = `{
  "toggleExplorerFiles.groups": { "Tests": ["a", "b"] },
  "editor.tabSize": 2
}
`;

describe("hide and show", () => {
    it.each([
        ["files.exclude present", WITH_EXCLUDES],
        ["files.exclude absent", WITHOUT_EXCLUDES],
        ["CRLF, files.exclude present", WITH_EXCLUDES.replaceAll("\n", "\r\n")],
        ["CRLF, files.exclude absent", WITHOUT_EXCLUDES.replaceAll("\n", "\r\n")],
    ])("restores the original text exactly: %s", (_name, text) => {
        const hidden = run(text, [hide(tests)]);
        expect(hidden.text).not.toBe(text);
        const shown = run(hidden.text, [show(tests)], hidden.record);
        expect(shown.text).toBe(text);
        expect(shown.record).toEqual(EMPTY_RECORD);
    });

    it("keeps comments and the user's entries while hidden", () => {
        const { text, excludes, record } = run(WITH_EXCLUDES, [hide(tests)]);
        expect(text).toContain("// mine");
        expect(text).toContain("// keep this");
        expect(excludes).toEqual({
            "**/node_modules": true,
            "**/tmp": false,
            "**/*.test.ts": true,
            shared: true,
        });
        expect(record.active).toEqual([tests]);
    });

    it("keeps an entry until every group using it is shown", () => {
        const hidden = run(WITH_EXCLUDES, [hide(tests, build)]);
        const one = run(hidden.text, [show(tests)], hidden.record);
        expect(one.excludes).toHaveProperty("shared", true);
        const both = run(one.text, [show(build)], one.record);
        expect(both.text).toBe(WITH_EXCLUDES);
    });

    it("releases a common entry when both groups are shown together", () => {
        const hidden = run(WITH_EXCLUDES, [hide(tests, build)]);
        expect(run(hidden.text, [show(tests, build)], hidden.record).text).toBe(WITH_EXCLUDES);
    });

    it("keeps files.exclude when the user added to the object we created", () => {
        const hidden = run(WITHOUT_EXCLUDES, [hide(tests)]);
        const edited = hidden.text.replace('"b": true', '"b": true, "mine": true');
        expect(run(edited, [show(tests)], hidden.record).excludes).toEqual({ mine: true });
    });

    it("keeps an empty files.exclude the user wrote", () => {
        const text = WITHOUT_EXCLUDES.replace("{\n", '{\n  "files.exclude": {},\n');
        const hidden = run(text, [hide(tests)]);
        expect(run(hidden.text, [show(tests)], hidden.record).excludes).toEqual({});
    });

    it("removes an entry that was already on, since the group controls it", () => {
        const text = `{"toggleExplorerFiles.groups":{"Tests":["a"]},"files.exclude":{"a":true,"b":true}}`;
        const hidden = run(text, [hide(tests)]);
        expect(hidden.text).toBe(text);
        expect(run(hidden.text, [show(tests)], hidden.record).excludes).toEqual({ b: true });
    });

    it("never changes a condition the user wrote", () => {
        const text = `{"toggleExplorerFiles.groups":{"Tests":["a"]},"files.exclude":{"a":{"when":"$(basename).ts"}}}`;
        const hidden = run(text, [hide(tests)]);
        expect(hidden.text).toBe(text);
        expect(run(hidden.text, [show(tests)], hidden.record).text).toBe(text);
    });

    it("turns on an entry set to false, and puts the false back exactly", () => {
        const text = `{
    "toggleExplorerFiles.groups": { "Tests": ["a", "b"], "Build": ["a"] },
    "files.exclude": {
        "a": false, // off on purpose
        "mine": true
    }
}`;
        const hidden = run(text, [hide(tests, build)]);
        expect(hidden.excludes).toEqual({ a: true, mine: true, b: true });
        expect(hidden.record).toMatchObject({ replaced: ["a"] });
        const one = run(hidden.text, [show(tests)], hidden.record);
        expect(one.excludes).toEqual({ a: true, mine: true });
        const both = run(one.text, [show(build)], one.record);
        expect(both.text).toBe(text);
        expect(both.record).toEqual(EMPTY_RECORD);
    });

    it("handles exceptions and awkward names like any other text", () => {
        const text = `{"toggleExplorerFiles.groups":{"constructor":["!**/a.ts","constructor"]}}`;
        const ref: GroupRef = { kind: "folder", name: "constructor" };
        const hidden = run(text, [hide(ref)]);
        expect(Object.keys(hidden.excludes ?? {})).toEqual(["!**/a.ts", "constructor"]);
        expect(run(hidden.text, [show(ref)], hidden.record).excludes).toBeUndefined();
    });
});

describe("editing groups", () => {
    it("applies only the difference while hidden", () => {
        const { excludes, record } = run(WITH_EXCLUDES, [
            hide(tests),
            (s, r) => planSetEntries(s, r, tests, entries("shared", "new", "new")),
        ]);
        expect(excludes).toEqual({
            "**/node_modules": true,
            "**/tmp": false,
            shared: true,
            new: true,
        });
        expect(record.active).toEqual([tests]);
    });

    it("changes nothing in files.exclude while shown", () => {
        const result = run(WITHOUT_EXCLUDES, [(s, r) => planSetEntries(s, r, build, entries("x"))]);
        expect(result.excludes).toBeUndefined();
        expect(parseSettings(result.text).groups).toEqual({
            Tests: entries("a", "b"),
            Build: entries("x"),
        });
    });

    it("creates the first group in an empty file", () => {
        const result = run("", [(s, r) => planSetEntries(s, r, shared, entries("x"))]);
        expect(parseSettings(result.text).sharedGroups).toEqual({ Tests: entries("x") });
        expect(result.text.endsWith("}\n")).toBe(true);
    });

    it("renames in place and stays hidden", () => {
        const { text, record, excludes } = run(WITH_EXCLUDES, [
            hide(tests),
            (s, r) => planRename(s, r, tests, "Specs"),
        ]);
        expect(Object.keys(parseSettings(text).groups)).toEqual(["Specs", "Build"]);
        expect(record.active).toEqual([{ kind: "folder", name: "Specs" }]);
        expect(excludes).toHaveProperty("shared", true);
    });

    it("deletes a hidden group with its entries, and the setting with its last group", () => {
        const { text, record } = run(WITHOUT_EXCLUDES, [
            hide(tests),
            (s, r) => planDelete(s, r, tests),
        ]);
        expect(JSON.parse(text)).toEqual({ "editor.tabSize": 2 });
        expect(record).toEqual(EMPTY_RECORD);
    });
});

describe("disabled patterns", () => {
    const off = (pattern: string): GroupEntry => ({ pattern, isDisabled: true });
    const text = `{
    "toggleExplorerFiles.groups": {
        "Tests": ["a", { "pattern": "b", "enabled": false }]
    }
}`;

    it("are skipped when the group is hidden", () => {
        const hidden = run(text, [hide(tests)]);
        expect(hidden.excludes).toEqual({ a: true });
        expect(run(hidden.text, [show(tests)], hidden.record).text).toBe(text);
    });

    it("leave and rejoin a hidden group at once", () => {
        const disabled = run(WITHOUT_EXCLUDES, [
            hide(tests),
            (s, r) => planSetEntries(s, r, tests, [...entries("a"), off("b")]),
        ]);
        expect(disabled.excludes).toEqual({ a: true });
        expect(JSON.parse(disabled.text)).toHaveProperty(
            ["toggleExplorerFiles.groups", "Tests"],
            ["a", { pattern: "b", enabled: false }],
        );
        const enabled = run(
            disabled.text,
            [(s, r) => planSetEntries(s, r, tests, entries("a", "b"))],
            disabled.record,
        );
        expect(enabled.excludes).toEqual({ a: true, b: true });
    });

    it("keep the group hidden when all are disabled, so enabling one hides its files", () => {
        const { text: allOff, record } = run(WITHOUT_EXCLUDES, [
            hide(tests),
            (s, r) => planSetEntries(s, r, tests, [off("a"), off("b")]),
        ]);
        const after = reconcile(parseSettings(allOff), record);
        expect(after.active).toEqual([tests]);
        const enabled = run(
            allOff,
            [(s, r) => planSetEntries(s, r, tests, [...entries("a"), off("b")])],
            after,
        );
        expect(enabled.excludes).toEqual({ a: true });
    });

    it("do not take over an entry the user wrote", () => {
        const own = text.replace("{\n", '{\n    "files.exclude": {\n        "b": true\n    },\n');
        expect(reconcile(parseSettings(own), EMPTY_RECORD).active).toEqual([]);
        const hidden = run(own, [hide(tests)]);
        expect(run(hidden.text, [show(tests)], hidden.record).text).toBe(own);
    });

    it("stay disabled when the group is renamed", () => {
        const renamed = run(text, [(s, r) => planRename(s, r, tests, "Specs")]);
        expect(parseSettings(renamed.text).groups).toEqual({ Specs: [...entries("a"), off("b")] });
    });
});

describe("reconcile", () => {
    const settings = (groups: object, excludes?: object, sharedGroups?: object) =>
        parseSettings(
            JSON.stringify({
                "toggleExplorerFiles.groups": groups,
                "toggleExplorerFiles.sharedGroups": sharedGroups,
                "files.exclude": excludes,
            }),
        );
    const activeNames = (groups: object, excludes: object, record = EMPTY_RECORD) =>
        reconcile(settings(groups, excludes), record).active.map(({ name }) => name);
    const record: FolderRecord = { active: [tests], replaced: ["a"], createdFilesExclude: true };

    it("returns the same record when nothing changed", () => {
        const current = settings({ Tests: ["a", "b"] }, { a: true, b: true, other: true });
        expect(reconcile(current, record)).toBe(record);
    });

    it("keeps a group hidden while some of its entries remain", () => {
        const current = settings({ Tests: ["a", "b"] }, { a: false, b: true });
        expect(reconcile(current, record)).toMatchObject({ active: [tests], replaced: [] });
    });

    it.each([
        ["gone", undefined],
        ["false", { a: false, b: false }],
    ])("treats a group as shown once all its entries are %s", (_name, excludes) => {
        const after = reconcile(settings({ Tests: ["a", "b"] }, excludes), record);
        expect(after).toMatchObject({ active: [], replaced: [] });
    });

    it("keeps an empty hidden group hidden", () => {
        expect(reconcile(settings({ Tests: [] }, {}), record).active).toEqual([tests]);
    });

    it("adopts a group whose entries are on without a record, and showing removes them", () => {
        const text = `{"toggleExplorerFiles.groups":{"Tests":["a","b"]},"files.exclude":{"a":true,"b":true,"mine":true}}`;
        const adopted = reconcile(parseSettings(text), EMPTY_RECORD);
        expect(adopted.active).toEqual([tests]);
        expect(run(text, [show(tests)], adopted).excludes).toEqual({ mine: true });
    });

    it("adopts shared groups too", () => {
        const current = settings({}, { a: true }, { Tests: ["a"] });
        expect(reconcile(current, EMPTY_RECORD).active).toEqual([shared]);
    });

    it("adopts a group of which only some entries are on", () => {
        expect(activeNames({ Tests: ["a", "b"] }, { a: true })).toEqual(["Tests"]);
    });

    it("ignores entries that are off, conditional or in no group", () => {
        const excludes = { a: false, b: { when: "x" }, other: true };
        expect(activeNames({ Tests: ["a", "b"] }, excludes)).toEqual([]);
    });

    it("prefers the group that fits when groups have an entry in common", () => {
        const groups = { Big: ["a", "b"], Small: ["a"] };
        expect(activeNames(groups, { a: true })).toEqual(["Small"]);
        expect(activeNames(groups, { a: true, b: true })).toEqual(["Big"]);
    });

    it("does not adopt a group whose entry belongs to a hidden one", () => {
        const active: FolderRecord = { ...EMPTY_RECORD, active: [tests] };
        expect(activeNames({ Other: ["a"], Tests: ["a"] }, { a: true }, active)).toEqual(["Tests"]);
    });

    it("follows a group renamed by hand", () => {
        expect(activeNames({ Specs: ["a", "b"] }, { a: true, b: true }, record)).toEqual(["Specs"]);
    });
});
