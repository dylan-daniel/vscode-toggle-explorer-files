import type { FormattingOptions, Node } from "jsonc-parser";

/**
 * Adds and removes whole lines of a JSON object. jsonc-parser edits right next to the neighbouring
 * value, which moves or deletes a comment at the end of that line.
 *
 * Both functions return undefined when the object is not laid out with one property per line.
 */

/** The rest of a line after a value: an optional comma and an optional comment. */
const LINE_REST = /^[ \t]*(,?)[ \t]*(?:\/\/[^\r\n]*|\/\*(?:(?!\*\/)[^\r\n])*\*\/)?[ \t]*(?=\r?\n)/;

function getEnd(node: Node): number {
    return node.offset + node.length;
}

function getLineRest(
    text: string,
    offset: number,
): { length: number; hasComma: boolean } | undefined {
    const match = LINE_REST.exec(text.slice(offset));
    return match === null ? undefined : { length: match[0].length, hasComma: match[1] === "," };
}

/** The whitespace before a node, or undefined when something else shares its line. */
function getIndent(text: string, node: Node): string | undefined {
    const before = text.slice(text.lastIndexOf("\n", node.offset - 1) + 1, node.offset);
    return /^[ \t]*$/.test(before) ? before : undefined;
}

export function insertPropertyLine(
    text: string,
    object: Node,
    property: { readonly key: string; readonly value: unknown; readonly index: number },
    formatting: FormattingOptions,
): string | undefined {
    const siblings = object.children ?? [];
    const [first] = siblings;
    const indent = first && getIndent(text, first);
    const previous = siblings[property.index - 1];
    const anchor = previous === undefined ? object.offset + 1 : getEnd(previous);
    const rest = getLineRest(text, anchor);
    if (indent === undefined || rest === undefined) {
        return undefined;
    }
    const eol = formatting.eol ?? "\n";
    const unit = formatting.insertSpaces === false ? "\t" : " ".repeat(formatting.tabSize ?? 4);
    const value = JSON.stringify(property.value, null, unit).replaceAll("\n", eol + indent);
    const isLast = property.index === siblings.length;
    // Keep the file's own style: a trailing comma only if it had one.
    const comma = isLast && !rest.hasComma ? "" : ",";
    const line = `${eol}${indent}${JSON.stringify(property.key)}: ${value}${comma}`;
    const lineEnd = anchor + rest.length;
    const missingComma = isLast && !rest.hasComma ? "," : "";
    return (
        text.slice(0, anchor) +
        missingComma +
        text.slice(anchor, lineEnd) +
        line +
        text.slice(lineEnd)
    );
}

export function removePropertyLine(text: string, object: Node, index: number): string | undefined {
    const siblings = object.children ?? [];
    const property = siblings[index];
    const rest = property && getLineRest(text, getEnd(property));
    if (property === undefined || rest === undefined || getIndent(text, property) === undefined) {
        return undefined;
    }
    const newline = text.lastIndexOf("\n", property.offset - 1);
    if (newline === -1) {
        return undefined;
    }
    const start = text[newline - 1] === "\r" ? newline - 1 : newline;
    const after = text.slice(getEnd(property) + rest.length);
    if (siblings.length === 1) {
        const open = object.offset + 1;
        const close = after.length - (text.length - getEnd(object)) - 1;
        // Write an object left without content as {}, but keep any comments inside it.
        if ((text.slice(open, start) + after.slice(0, close)).trim() === "") {
            return text.slice(0, open) + after.slice(close);
        }
    }
    const previous = siblings[index - 1];
    if (previous === undefined || index < siblings.length - 1 || rest.hasComma) {
        return text.slice(0, start) + after;
    }
    // The line above becomes the last one, so its comma has to go too.
    const comma = /^[ \t]*,/.exec(text.slice(getEnd(previous)));
    if (comma === null) {
        return undefined;
    }
    const commaEnd = getEnd(previous) + comma[0].length;
    return text.slice(0, commaEnd - 1) + text.slice(commaEnd, start) + after;
}
