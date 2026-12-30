import { describe, expect, it } from "vitest";

import { applyChanges, parseSettings, SettingsParseError } from "../../../src/core/settings-text";
import type { SettingsChange } from "../../../src/types";

const on = (...patterns: string[]) => patterns.map((pattern) => ({ pattern, isDisabled: false }));

describe("parseSettings", () => {
    it("treats empty text as an empty file", () => {
        const result = parseSettings("");
        expect({ ...result.groups }).toEqual({});
        expect({ ...result.sharedGroups }).toEqual({});
        expect(result.filesExclude).toBeUndefined();
    });

    it("treats blank text as an empty file", () => {
        const result = parseSettings("  \n  \n");
        expect({ ...result.groups }).toEqual({});
        expect(result.filesExclude).toBeUndefined();
    });

    it("reads dotted setting names as single keys", () => {
        const text = JSON.stringify({
            "toggleExplorerFiles.groups": { g1: ["a", "b"], g2: ["c"] },
            "toggleExplorerFiles.sharedGroups": { s1: ["d"] },
            "files.exclude": { x: true },
        });
        const result = parseSettings(text);
        expect({ ...result.groups }).toEqual({ g1: on("a", "b"), g2: on("c") });
        expect({ ...result.sharedGroups }).toEqual({ s1: on("d") });
        expect(result.filesExclude).toEqual({ x: true });
    });

    it("returns empty maps when the group settings are absent", () => {
        const result = parseSettings('{"files.exclude": {"x": true}}');
        expect({ ...result.groups }).toEqual({});
        expect({ ...result.sharedGroups }).toEqual({});
    });

    it("ignores groups that are not lists of patterns", () => {
        const text = JSON.stringify({
            "toggleExplorerFiles.groups": {
                good: ["a"],
                str: "notarray",
                num: 5,
                mixedArray: ["ok", 2],
                noPattern: [{ enabled: false }],
                nested: { a: 1 },
                nullEntry: null,
            },
        });
        const result = parseSettings(text);
        expect({ ...result.groups }).toEqual({ good: on("a") });
    });

    it("reads disabled patterns", () => {
        const items = ["a", { pattern: "b", enabled: false }, { pattern: "c", enabled: true }];
        const text = JSON.stringify({ "toggleExplorerFiles.groups": { g: items } });
        expect(parseSettings(text).groups.g).toEqual([
            ...on("a"),
            { pattern: "b", isDisabled: true },
            ...on("c"),
        ]);
    });

    it("preserves a user's own false value in files.exclude", () => {
        const text = JSON.stringify({ "files.exclude": { userFalse: false } });
        const result = parseSettings(text);
        expect(result.filesExclude).toEqual({ userFalse: false });
        expect(result.filesExclude?.userFalse).toBe(false);
    });

    it("accepts comments and trailing commas", () => {
        const text = '{\n  // a comment\n  "files.exclude": { "x": true, },\n}';
        const result = parseSettings(text);
        expect(result.filesExclude).toEqual({ x: true });
    });

    it("throws SettingsParseError on broken JSON", () => {
        expect(() => parseSettings('{ "a": 1 ')).toThrow(SettingsParseError);
    });

    it("throws SettingsParseError on a non-object root", () => {
        expect(() => parseSettings("[1,2]")).toThrow(SettingsParseError);
        expect(() => parseSettings('"str"')).toThrow(SettingsParseError);
        expect(() => parseSettings("5")).toThrow(SettingsParseError);
        expect(() => parseSettings("null")).toThrow(SettingsParseError);
    });

    it("does not break on __proto__ or constructor group names", () => {
        const text =
            '{"toggleExplorerFiles.groups": {"__proto__": ["a"], "constructor": ["b"], "normal": ["c"]}}';
        const result = parseSettings(text);
        expect(result.groups.normal).toEqual(on("c"));
        expect(Object.hasOwn(result.groups, "normal")).toBe(true);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
});

describe("applyChanges", () => {
    it("returns text unchanged when there are no changes", () => {
        const text = '{\n    "a": 1\n}\n';
        expect(applyChanges(text, [])).toBe(text);
    });

    it("adds a key preserving indentation and existing keys", () => {
        const text = '{\n    "files.exclude": {\n        "a": true\n    }\n}\n';
        const result = applyChanges(text, [{ path: ["files.exclude", "b"], value: true }]);
        expect(result).toBe(
            '{\n    "files.exclude": {\n        "a": true,\n        "b": true\n    }\n}\n',
        );
    });

    it("keeps a comment inside files.exclude across an add then remove", () => {
        const original =
            '{\n    "files.exclude": {\n        // note\n        "a": true\n    }\n}\n';
        const added = applyChanges(original, [{ path: ["files.exclude", "b"], value: true }]);
        expect(added).toContain("// note");
        const removed = applyChanges(added, [{ path: ["files.exclude", "b"], value: undefined }]);
        expect(removed).toBe(original);
    });

    it("round-trips a created files.exclude byte for byte", () => {
        const original = '{\n    "editor.formatOnSave": true\n}\n';
        const added = applyChanges(original, [
            { path: ["files.exclude", "node_modules"], value: true },
        ]);
        const keyRemoved = applyChanges(added, [
            { path: ["files.exclude", "node_modules"], value: undefined },
        ]);
        const objectRemoved = applyChanges(keyRemoved, [
            { path: ["files.exclude"], value: undefined },
        ]);
        expect(objectRemoved).toBe(original);
    });

    it("preserves CRLF line endings and round-trips", () => {
        const original = '{\r\n    "files.exclude": {\r\n        "a": true\r\n    }\r\n}\r\n';
        const added = applyChanges(original, [{ path: ["files.exclude", "b"], value: true }]);
        expect(added).toBe(
            '{\r\n    "files.exclude": {\r\n        "a": true,\r\n        "b": true\r\n    }\r\n}\r\n',
        );
        const removed = applyChanges(added, [{ path: ["files.exclude", "b"], value: undefined }]);
        expect(removed).toBe(original);
    });

    it("never changes a user's own false value while adding another key", () => {
        const original =
            '{\n    "files.exclude": {\n        "userFalse": false\n    },\n    "x": 1\n}\n';
        const added = applyChanges(original, [{ path: ["files.exclude", "mine"], value: true }]);
        expect(added).toContain('"userFalse": false');
        expect(added).toContain('"mine": true');
        const removed = applyChanges(added, [
            { path: ["files.exclude", "mine"], value: undefined },
        ]);
        expect(removed).toBe(original);
    });

    it("treats a dotted pattern as a single path segment", () => {
        const result = applyChanges("{}", [{ path: ["files.exclude", "my.key"], value: true }]);
        expect(JSON.parse(result)).toEqual({ "files.exclude": { "my.key": true } });
    });

    it("writes a new file with 4-space indentation and a trailing newline", () => {
        const result = applyChanges("", [{ path: ["files.exclude", "node_modules"], value: true }]);
        expect(result).toBe('{\n    "files.exclude": {\n        "node_modules": true\n    }\n}\n');
    });

    it("writes a blank file with 4-space indentation and a trailing newline", () => {
        const result = applyChanges("  \n ", [{ path: ["a"], value: 1 }]);
        expect(result).toBe('{\n    "a": 1\n}\n');
    });

    it("removing the last or only key leaves valid JSON", () => {
        const text = '{\n    "files.exclude": {\n        "a": true\n    }\n}\n';
        const result = applyChanges(text, [{ path: ["files.exclude", "a"], value: undefined }]);
        expect(JSON.parse(result)).toEqual({ "files.exclude": {} });
    });

    it("applies multiple changes in order", () => {
        const changes: readonly SettingsChange[] = [
            { path: ["files.exclude", "a"], value: true },
            { path: ["files.exclude", "b"], value: true },
        ];
        const result = applyChanges("{}", changes);
        expect(JSON.parse(result)).toEqual({ "files.exclude": { a: true, b: true } });
    });

    describe("in files.exclude", () => {
        const change = (key: string, value: unknown): SettingsChange => ({
            path: ["files.exclude", key],
            value,
        });
        const file = (...lines: string[]) => [
            "{",
            '    "files.exclude": {',
            ...lines.map((line) => `        ${line}`),
            "    }",
            "}",
            "",
        ];

        it.each([
            ["first", "!a", 0],
            ["in the middle", "docs", 2],
            ["last", "zoo", 3],
        ])("sorts a key in %s and leaves every comment on its line", (_name, key, position) => {
            const lines = [
                '"**/dist": true, // built',
                '"d": false, /* why */',
                '"src": true // mine',
            ];
            for (const eol of ["\n", "\r\n"]) {
                const text = file(...lines).join(eol);
                const added = applyChanges(text, [change(key, true)]);
                const expected = [...lines];
                if (position === lines.length) {
                    expected[2] = '"src": true, // mine';
                    expected.push(`"${key}": true`);
                } else {
                    expected.splice(position, 0, `"${key}": true,`);
                }
                expect(added).toBe(file(...expected).join(eol));
                expect(applyChanges(added, [change(key, undefined)])).toBe(text);
            }
        });

        it("does not reorder the user's own keys", () => {
            const text = file('"z": true,', '"a": true').join("\n");
            const added = applyChanges(text, [change("m", true)]);
            expect(added).toBe(file('"m": true,', '"z": true,', '"a": true').join("\n"));
        });

        it.each(["\n", "\r\n"])("closes up the braces when the last key goes (%j)", (eol) => {
            const empty = ["{", '    "files.exclude": {},', '    "x": 1', "}", ""].join(eol);
            const spread = empty.replace("{}", `{${eol}    }`);
            const full = empty.replace("{}", `{${eol}        "a": true${eol}    }`);
            expect(applyChanges(empty, [change("a", true)])).toBe(full);
            expect(applyChanges(spread, [change("a", true)])).toBe(full);
            expect(applyChanges(full, [change("a", undefined)])).toBe(empty);
        });

        it("keeps a comment inside the braces when the last key goes", () => {
            const text = file("// mine", '"a": true').join("\n");
            const expected = file("// mine").join("\n");
            expect(applyChanges(text, [change("a", undefined)])).toBe(expected);
        });

        it("keeps a trailing comma style", () => {
            const text = file('"a": true, // x').join("\n");
            const added = applyChanges(text, [change("b", true)]);
            expect(added).toBe(file('"a": true, // x', '"b": true,').join("\n"));
            expect(applyChanges(added, [change("b", undefined)])).toBe(text);
        });

        it("sorts in a one-line object too", () => {
            const added = applyChanges('{"files.exclude":{"a":true,"c":true}}', [
                change("b", true),
            ]);
            expect(Object.keys(parseSettings(added).filesExclude ?? {})).toEqual(["a", "b", "c"]);
        });

        it("keeps the comment above when the whole setting is added and removed", () => {
            const text = '{\n    "editor.tabSize": 2 // two\n}\n';
            const added = applyChanges(text, [change("a", true)]);
            expect(added).toContain(
                '"editor.tabSize": 2, // two\n    "files.exclude": {\n        "a": true\n    }\n}',
            );
            expect(applyChanges(added, [{ path: ["files.exclude"], value: undefined }])).toBe(text);
        });
    });
});
