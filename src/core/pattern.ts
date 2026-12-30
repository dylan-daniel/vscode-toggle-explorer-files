/**
 * Validation and escaping for `files.exclude` glob patterns.
 *
 * Pure logic: no `vscode` import. Globs follow the VS Code subset documented in
 * `brain/findings/files_exclude.md`: `*`, `?`, `**`, `{a,b}`, `[abc]`, `[a-z]`, `[!a]`.
 * No regex, no extglob, no nested braces, no backslash escapes.
 */

/** Extglob operators that VS Code globs do not support. */
const EXTGLOB_MARKERS = ["@(", "!(", "+(", "*(", "?("] as const;

/** A short user-facing sentence describing why the pattern is rejected, or undefined when fine. */
export function getPatternProblem(text: string): string | undefined {
    // A leading "!" marks an exception; the rest follows the same rules.
    const isExtendedGlob = text.startsWith("!(");
    const pattern = text.startsWith("!") && !isExtendedGlob ? text.slice(1) : text;
    if (text === "") {
        return "Pattern cannot be empty.";
    }
    if (pattern.includes("\\")) {
        return "Use / between folders.";
    }
    if (pattern.startsWith(" ") || pattern.endsWith(" ")) {
        return "Pattern cannot start or end with a space.";
    }
    if (/^[A-Za-z]:/.test(pattern)) {
        return "Pattern cannot contain a drive letter.";
    }
    if (pattern.startsWith("/")) {
        return "Pattern cannot be an absolute path.";
    }
    if (
        pattern === "." ||
        pattern === ".." ||
        pattern.startsWith("./") ||
        pattern.startsWith("../") ||
        pattern.split("/").includes("..")
    ) {
        return "Pattern cannot contain ./ or ../ steps.";
    }
    if (text === "!") {
        return "Pattern cannot be only !.";
    }
    if (EXTGLOB_MARKERS.some((marker) => pattern.includes(marker))) {
        return "Pattern cannot use extended globs like @(a|b).";
    }
    const braceProblem = checkBraces(pattern);
    if (braceProblem !== undefined) {
        return braceProblem;
    }
    if (!bracketsBalanced(pattern)) {
        return "Pattern has unbalanced brackets. Write a literal [ as [[] and a literal ] as []].";
    }
    return undefined;
}

/**
 * Braces must be balanced and never nested. Braces inside a bracket class are literal.
 * Returns a problem sentence, or undefined.
 */
function checkBraces(pattern: string): string | undefined {
    let depth = 0;
    let inBracket = false;
    for (const char of pattern) {
        if (char === "[") {
            inBracket = true;
            continue;
        }
        if (char === "]") {
            inBracket = false;
            continue;
        }
        if (inBracket) {
            continue;
        }
        if (char === "{") {
            depth++;
            if (depth > 1) {
                return "Pattern has nested braces.";
            }
        } else if (char === "}") {
            depth--;
            if (depth < 0) {
                return "Pattern has unbalanced braces.";
            }
        }
    }
    return depth === 0 ? undefined : "Pattern has unbalanced braces.";
}

/**
 * Follows VS Code's own parser: `[` opens a class, a `]` right after it is literal, and the next `]`
 * closes it. A `]` outside a class would make the whole pattern match nothing.
 */
function bracketsBalanced(pattern: string): boolean {
    let content: string | undefined;
    for (const char of pattern) {
        if (content === undefined) {
            if (char === "]") {
                return false;
            }
            content = char === "[" ? "" : undefined;
        } else {
            content = char === "]" && content !== "" ? undefined : content + char;
        }
    }
    return content === undefined;
}

/**
 * Escapes a literal relative path into a glob pattern.
 *
 * `[` and `]` become `[[]` and `[]]`, `*` and `?` become `[*]` and `[?]`. `{`, `}` and a leading `!` become
 * `?`, since VS Code cannot escape them safely across `/`. The result passes
 * {@link getPatternProblem}.
 */
export function escapePath(relativePath: string): string {
    let result = "";
    for (const char of relativePath) {
        switch (char) {
            case "[":
                result += "[[]";
                break;
            // On its own, "]" makes the Explorer match nothing.
            case "]":
                result += "[]]";
                break;
            case "*":
                result += "[*]";
                break;
            case "?":
                result += "[?]";
                break;
            case "{":
            case "}":
                result += "?";
                break;
            default:
                result += char;
        }
    }
    return result.startsWith("!") ? `?${result.slice(1)}` : result;
}
