import type { Memento } from "vscode";

import { EMPTY_RECORD } from "../core/plan";
import type { FolderRecord } from "../types";

const KEY_PREFIX = "folderRecord:";

/** Keeps each folder's record in workspace state. */
export class RecordStore {
    constructor(private readonly state: Memento) {}

    get(folderUri: string): FolderRecord {
        const saved = this.state.get<Partial<FolderRecord>>(KEY_PREFIX + folderUri);
        // Records saved by another version may lack fields or hold extra ones.
        return {
            active: saved?.active ?? EMPTY_RECORD.active,
            replaced: saved?.replaced ?? EMPTY_RECORD.replaced,
            createdFilesExclude: saved?.createdFilesExclude ?? EMPTY_RECORD.createdFilesExclude,
        };
    }

    async set(folderUri: string, record: FolderRecord): Promise<void> {
        await this.state.update(KEY_PREFIX + folderUri, record);
    }
}
