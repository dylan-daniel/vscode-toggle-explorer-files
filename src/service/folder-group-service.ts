import {
    type Disposable,
    EventEmitter,
    type Memento,
    RelativePattern,
    type Uri,
    workspace,
    type WorkspaceFolder,
} from "vscode";

import {
    getAllRefs,
    planDelete,
    planHide,
    planRename,
    planSetEntries,
    planShow,
    reconcile,
    runSteps,
    type Step,
} from "../core/plan";
import { parseSettings } from "../core/settings-text";
import { describeFolder, mergeShared } from "../core/status";
import type {
    FolderRecord,
    FolderSettings,
    FolderView,
    GroupEntry,
    GroupRef,
    GroupService,
    GroupTarget,
    GroupView,
    Snapshot,
} from "../types";
import { RecordStore } from "./record-store";
import {
    getSettingsUri,
    hasUnsavedSettings,
    readSettingsText,
    writeSettingsText,
} from "./settings-file";

interface LoadedFolder {
    readonly folderUri: string;
    readonly name: string;
    readonly text: string;
    readonly settings: FolderSettings;
    readonly record: FolderRecord;
}

type StepFactory = (folder: LoadedFolder) => readonly Step[];

const EMPTY_SNAPSHOT: Snapshot = { folders: [], shared: [], isAnyHidden: false };

function toRef(target: GroupTarget): GroupRef {
    return { kind: target.scope.kind, name: target.name };
}

function toEnabledEntry(pattern: string): GroupEntry {
    return { pattern, isDisabled: false };
}

function getEntries(group: GroupView): GroupEntry[] {
    return group.patterns.map(({ pattern, status }) => ({
        pattern,
        isDisabled: status === "disabled",
    }));
}

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function getUserExcludes(): Readonly<Record<string, unknown>> {
    const inspected = workspace
        .getConfiguration("files", null)
        .inspect<Record<string, unknown>>("exclude");
    return inspected?.globalValue ?? {};
}

/** Stores groups in each folder's own `.vscode/settings.json`; writes nothing else. */
export class FolderGroupService implements GroupService {
    private readonly changeEmitter = new EventEmitter<void>();
    readonly onDidChange = this.changeEmitter.event;

    private readonly records: RecordStore;
    private readonly subscriptions: Pick<Disposable, "dispose">[];
    private watchers: Disposable[] = [];
    private snapshot = EMPTY_SNAPSHOT;
    private queue: Promise<unknown> = Promise.resolve();

    constructor(state: Memento) {
        this.records = new RecordStore(state);
        this.subscriptions = [
            this.changeEmitter,
            workspace.onDidChangeWorkspaceFolders(() => {
                this.watchFolders();
                this.refreshSoon();
            }),
            workspace.onDidChangeConfiguration((event) => {
                if (event.affectsConfiguration("files.exclude")) {
                    this.refreshSoon();
                }
            }),
        ];
        this.watchFolders();
    }

    dispose(): void {
        [...this.subscriptions, ...this.watchers].forEach((item) => {
            item.dispose();
        });
    }

    getSnapshot(): Snapshot {
        return this.snapshot;
    }

    getSettingsUri(folderUri: string): Uri {
        return getSettingsUri(folderUri);
    }

    /** Reads every folder again and updates the snapshot. */
    refresh(): Promise<void> {
        return this.enqueue(() => this.reload());
    }

    createGroup(target: GroupTarget, patterns: readonly string[]): Promise<void> {
        return this.enqueue(async () => {
            await this.assertNameIsFree(target);
            const ref = toRef(target);
            await this.apply(target, () => [
                (s, r) => planSetEntries(s, r, ref, patterns.map(toEnabledEntry)),
            ]);
        });
    }

    addPatterns(target: GroupTarget, patterns: readonly string[]): Promise<void> {
        return this.editEntries(target, (current) => [
            ...current.map((item) =>
                patterns.includes(item.pattern) ? toEnabledEntry(item.pattern) : item,
            ),
            ...patterns.map(toEnabledEntry),
        ]);
    }

    replacePattern(target: GroupTarget, oldPattern: string, newPattern: string): Promise<void> {
        return this.editEntries(target, (current) =>
            current.map((item) =>
                item.pattern === oldPattern ? { ...item, pattern: newPattern } : item,
            ),
        );
    }

    removePattern(target: GroupTarget, pattern: string): Promise<void> {
        return this.editEntries(target, (current) =>
            current.filter((item) => item.pattern !== pattern),
        );
    }

    setPatternDisabled(target: GroupTarget, pattern: string, isDisabled: boolean): Promise<void> {
        return this.editEntries(target, (current) =>
            current.map((item) => (item.pattern === pattern ? { pattern, isDisabled } : item)),
        );
    }

    renameGroup(target: GroupTarget, newName: string): Promise<void> {
        return this.enqueue(async () => {
            if (newName === target.name) {
                return;
            }
            await this.assertNameIsFree({ ...target, name: newName });
            const ref = toRef(target);
            await this.apply(target, () => [(s, r) => planRename(s, r, ref, newName)]);
        });
    }

    deleteGroup(target: GroupTarget): Promise<void> {
        const ref = toRef(target);
        return this.enqueue(() => this.apply(target, () => [(s, r) => planDelete(s, r, ref)]));
    }

    hideGroup(target: GroupTarget): Promise<void> {
        return this.enqueue(async () => {
            await this.apply(target, this.writeEverywhere(await this.requireGroup(target), true));
        });
    }

    showGroup(target: GroupTarget): Promise<void> {
        const ref = toRef(target);
        return this.enqueue(() => this.apply(target, () => [(s, r) => planShow(s, r, [ref])]));
    }

    hideAll(): Promise<void> {
        return this.enqueue(async () => {
            await this.reload();
            const { shared } = this.snapshot;
            await this.applyToFolders(await this.loadAll(), (folder) => [
                // Shared groups may be missing in a folder, so write them first.
                ...shared.flatMap((group) => this.writeEverywhere(group, true)(folder)),
                (s, r) => planHide(s, r, getAllRefs(s)),
            ]);
        });
    }

    showAll(): Promise<void> {
        return this.enqueue(async () => {
            await this.applyToFolders(await this.loadAll(), () => [
                (s, r) => planShow(s, r, getAllRefs(s)),
            ]);
        });
    }

    syncSharedGroup(target: GroupTarget): Promise<void> {
        return this.enqueue(async () => {
            const group = await this.requireGroup(target);
            await this.apply(target, this.writeEverywhere(group, group.isHidden));
        });
    }

    private editEntries(
        target: GroupTarget,
        edit: (current: readonly GroupEntry[]) => readonly GroupEntry[],
    ): Promise<void> {
        return this.enqueue(async () => {
            const group = await this.requireGroup(target);
            const next = edit(getEntries(group));
            const ref = toRef(target);
            await this.apply(target, () => [(s, r) => planSetEntries(s, r, ref, next)]);
        });
    }

    /** Steps that give a folder the group's merged rows, hidden when asked. */
    private writeEverywhere(group: GroupView, isHidden: boolean): StepFactory {
        const ref = toRef(group.target);
        const entries = getEntries(group);
        return () => [
            (s, r) => planSetEntries(s, r, ref, entries),
            (s, r) => (isHidden ? planHide(s, r, [ref]) : { changes: [], record: r }),
        ];
    }

    /** Reads the files again first, so an edit made by hand a moment ago is not lost. */
    private async findGroup(target: GroupTarget): Promise<GroupView | undefined> {
        await this.reload();
        const { scope } = target;
        const groups =
            scope.kind === "shared"
                ? this.snapshot.shared
                : this.snapshot.folders.find(({ folderUri }) => folderUri === scope.folderUri)
                      ?.groups;
        return groups?.find((group) => group.target.name === target.name);
    }

    private async requireGroup(target: GroupTarget): Promise<GroupView> {
        const group = await this.findGroup(target);
        if (group === undefined) {
            throw new Error(`The group "${target.name}" no longer exists.`);
        }
        return group;
    }

    private async assertNameIsFree(target: GroupTarget): Promise<void> {
        if ((await this.findGroup(target)) !== undefined) {
            throw new Error(`A group named "${target.name}" already exists here.`);
        }
    }

    private async apply(target: GroupTarget, getSteps: StepFactory): Promise<void> {
        const { scope } = target;
        const folders = (workspace.workspaceFolders ?? []).filter(
            ({ uri }) => scope.kind === "shared" || uri.toString() === scope.folderUri,
        );
        if (folders.length === 0) {
            throw new Error("Open a folder first: groups are stored in the project's settings.");
        }
        await this.applyToFolders(
            await Promise.all(folders.map((item) => this.load(item))),
            getSteps,
        );
    }

    /** Works out every folder's result before writing any, so a bad file stops the whole action. */
    private async applyToFolders(
        folders: readonly LoadedFolder[],
        getSteps: StepFactory,
    ): Promise<void> {
        const results = folders.map((folder) => ({
            folder,
            result: runSteps(folder.text, folder.record, getSteps(folder)),
        }));
        const unsaved = results.find(
            ({ folder, result }) =>
                result.text !== folder.text && hasUnsavedSettings(folder.folderUri),
        );
        if (unsaved !== undefined) {
            throw new Error(
                `Save .vscode/settings.json in "${unsaved.folder.name}" first: it has unsaved changes.`,
            );
        }
        try {
            for (const { folder, result } of results) {
                await this.save(folder, result);
            }
        } finally {
            await this.reload();
        }
    }

    private async save(
        { folderUri, text, record }: LoadedFolder,
        result: { readonly text: string; readonly record: FolderRecord },
    ): Promise<void> {
        // The record goes first, so a crash in between cannot lose which entries were `false`.
        await this.records.set(folderUri, result.record);
        if (result.text === text) {
            return;
        }
        try {
            await writeSettingsText(folderUri, result.text);
        } catch (error) {
            await this.records.set(folderUri, record);
            throw error;
        }
    }

    private async load({ uri, name }: WorkspaceFolder): Promise<LoadedFolder> {
        const folderUri = uri.toString();
        const text = await readSettingsText(folderUri);
        let settings: FolderSettings;
        try {
            settings = parseSettings(text);
        } catch (error) {
            throw new Error(
                `Cannot use .vscode/settings.json in "${name}": ${getErrorMessage(error)}`,
                { cause: error },
            );
        }
        const saved = this.records.get(folderUri);
        const record = reconcile(settings, saved);
        if (record !== saved) {
            await this.records.set(folderUri, record);
        }
        return { folderUri, name, text, settings, record };
    }

    private loadAll(): Promise<LoadedFolder[]> {
        return Promise.all((workspace.workspaceFolders ?? []).map((folder) => this.load(folder)));
    }

    private async reload(): Promise<void> {
        const userExcludes = getUserExcludes();
        const shared: GroupView[][] = [];
        const folders = await Promise.all(
            (workspace.workspaceFolders ?? []).map(async (folder): Promise<FolderView> => {
                const base = { folderUri: folder.uri.toString(), name: folder.name };
                try {
                    const { settings, record } = await this.load(folder);
                    const views = describeFolder(base.folderUri, settings, record, userExcludes);
                    shared[folder.index] = views.shared;
                    return { ...base, groups: views.groups, problem: undefined };
                } catch (error) {
                    return { ...base, groups: [], problem: getErrorMessage(error) };
                }
            }),
        );
        const mergedShared = mergeShared(Object.values(shared));
        const next: Snapshot = {
            folders,
            shared: mergedShared,
            isAnyHidden: [...mergedShared, ...folders.flatMap(({ groups }) => groups)].some(
                ({ isHidden }) => isHidden,
            ),
        };
        if (JSON.stringify(next) !== JSON.stringify(this.snapshot)) {
            this.snapshot = next;
            this.changeEmitter.fire();
        }
    }

    private enqueue<T>(action: () => Promise<T>): Promise<T> {
        const result = this.queue.then(action);
        // A failed action must not block the ones after it; its caller gets the error.
        this.queue = result.catch(() => undefined);
        return result;
    }

    private refreshSoon(): void {
        this.refresh().catch((error: unknown) => {
            console.error("Toggle Explorer File Groups: refresh failed", error);
        });
    }

    private watchFolders(): void {
        this.watchers.forEach((watcher) => {
            watcher.dispose();
        });
        const refresh = (): void => {
            this.refreshSoon();
        };
        this.watchers = (workspace.workspaceFolders ?? []).flatMap((folder) => {
            const watcher = workspace.createFileSystemWatcher(
                new RelativePattern(folder, ".vscode/settings.json"),
            );
            return [
                watcher,
                watcher.onDidCreate(refresh),
                watcher.onDidChange(refresh),
                watcher.onDidDelete(refresh),
            ];
        });
    }
}
