import { FileSystemError, Uri, workspace } from "vscode";

export function getSettingsUri(folderUri: string): Uri {
    return Uri.joinPath(Uri.parse(folderUri, true), ".vscode", "settings.json");
}

/** The file's text, or an empty string when there is no file. */
export async function readSettingsText(folderUri: string): Promise<string> {
    try {
        const bytes = await workspace.fs.readFile(getSettingsUri(folderUri));
        return new TextDecoder().decode(bytes);
    } catch (error) {
        if (error instanceof FileSystemError && error.code === "FileNotFound") {
            return "";
        }
        throw error;
    }
}

/** Writes the file, creating it and `.vscode` when missing. */
export async function writeSettingsText(folderUri: string, text: string): Promise<void> {
    await workspace.fs.writeFile(getSettingsUri(folderUri), new TextEncoder().encode(text));
}

export function hasUnsavedSettings(folderUri: string): boolean {
    const uri = getSettingsUri(folderUri).toString();
    return workspace.textDocuments.some(
        (document) => document.isDirty && document.uri.toString() === uri,
    );
}
