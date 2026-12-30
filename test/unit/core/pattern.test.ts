import { describe, expect, it } from "vitest";

import { escapePath, getPatternProblem } from "../../../src/core/pattern";

describe("getPatternProblem", () => {
    describe("accepts valid globs", () => {
        const valid = [
            "normal/path.txt",
            "*.txt",
            "**/x",
            "{a,b}",
            "{a,b}/**/c",
            "[!0-9]",
            "[[]",
            "[]]",
            "src/[[]id[]].ts",
            "!foo",
            "!node_modules/**",
            "foo(bar)",
            "(foo)",
            "a/b/c",
            "node_modules/**",
            "*.d.ts",
            "src/**/*.{ts,tsx}",
        ];
        for (const pattern of valid) {
            it(`accepts ${JSON.stringify(pattern)}`, () => {
                expect(getPatternProblem(pattern)).toBeUndefined();
            });
        }
    });

    describe("rejects invalid globs", () => {
        const cases: readonly [string, string][] = [
            ["", "Pattern cannot be empty."],
            [" foo", "Pattern cannot start or end with a space."],
            ["foo ", "Pattern cannot start or end with a space."],
            ["!", "Pattern cannot be only !."],
            ["foo\\bar", "Use / between folders."],
            ["C:/x", "Pattern cannot contain a drive letter."],
            ["C:\\x", "Use / between folders."],
            ["/abs/path", "Pattern cannot be an absolute path."],
            ["./x", "Pattern cannot contain ./ or ../ steps."],
            ["../x", "Pattern cannot contain ./ or ../ steps."],
            [".", "Pattern cannot contain ./ or ../ steps."],
            ["..", "Pattern cannot contain ./ or ../ steps."],
            ["{a", "Pattern has unbalanced braces."],
            ["a}", "Pattern has unbalanced braces."],
            ["{a{b}c}", "Pattern has nested braces."],
            [
                "[a",
                "Pattern has unbalanced brackets. Write a literal [ as [[] and a literal ] as []].",
            ],
            [
                "a]",
                "Pattern has unbalanced brackets. Write a literal [ as [[] and a literal ] as []].",
            ],
            [
                "src/[[]id].ts",
                "Pattern has unbalanced brackets. Write a literal [ as [[] and a literal ] as []].",
            ],
            ["@(a|b)", "Pattern cannot use extended globs like @(a|b)."],
            ["!(a)", "Pattern cannot use extended globs like @(a|b)."],
            ["+(a)", "Pattern cannot use extended globs like @(a|b)."],
            ["*(a)", "Pattern cannot use extended globs like @(a|b)."],
            ["?(a)", "Pattern cannot use extended globs like @(a|b)."],
        ];
        for (const [pattern, message] of cases) {
            it(`rejects ${JSON.stringify(pattern)} with ${JSON.stringify(message)}`, () => {
                expect(getPatternProblem(pattern)).toBe(message);
            });
        }
    });
});

describe("escapePath", () => {
    const cases: readonly [string, string][] = [
        ["normal/path.txt", "normal/path.txt"],
        ["foo[bar]", "foo[[]bar[]]"],
        ["app/[[...slug]]/page.tsx", "app/[[][[]...slug[]][]]/page.tsx"],
        ["star*file", "star[*]file"],
        ["q?file", "q[?]file"],
        ["brace{file}", "brace?file?"],
        ["!leading", "?leading"],
        ["no-specials", "no-specials"],
        ["a/b/*", "a/b/[*]"],
    ];
    for (const [input, expected] of cases) {
        it(`escapes ${JSON.stringify(input)} to ${JSON.stringify(expected)}`, () => {
            const result = escapePath(input);
            expect(result).toBe(expected);
            expect(getPatternProblem(result)).toBeUndefined();
        });
    }

    it("never leaves a result that fails validation", () => {
        const inputs = ["a[b*c?d{e}f", "!x", "**", "][", "a]b[c", "?(x)", "{}"];
        for (const input of inputs) {
            const result = escapePath(input);
            expect(getPatternProblem(result)).toBeUndefined();
        }
    });
});
