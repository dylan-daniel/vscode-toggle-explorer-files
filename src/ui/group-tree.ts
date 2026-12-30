import {
    EventEmitter,
    FileDecoration,
    type FileDecorationProvider,
    ThemeColor,
    ThemeIcon,
    type TreeDataProvider,
    TreeItem,
    TreeItemCheckboxState,
    TreeItemCollapsibleState,
    Uri,
} from "vscode";

import type { FolderView, GroupService, GroupView, PatternStatus, PatternView } from "../types";
import {
    describeGroupRow,
    describePatternRow,
    getAllGroups,
    getCheckboxTooltip,
    getGroupContext,
    getGroupKey,
    getPatternTooltip,
    sortPatterns,
} from "./presentation";

export type TreeNode =
    | { readonly type: "shared" }
    | { readonly type: "folder"; readonly folder: FolderView }
    | { readonly type: "problem"; readonly folder: FolderView }
    | { readonly type: "group"; readonly group: GroupView }
    | { readonly type: "pattern"; readonly group: GroupView; readonly view: PatternView }
    | { readonly type: "add"; readonly group: GroupView };

const STATUS_ICON: Readonly<Record<PatternStatus, string>> = {
    shown: "eye",
    hidden: "eye-closed",
    hiddenElsewhere: "eye-closed",
    conditional: "filter",
    disabled: "circle-slash",
    missing: "warning",
};

const DISABLED_SCHEME = "toggle-explorer-files-disabled";
const DISABLED_COLOR = new ThemeColor("disabledForeground");

/** Fades the rows of disabled patterns; a decoration is how VS Code lets a row have a color. */
export const disabledRowDecorations: FileDecorationProvider = {
    provideFileDecoration: ({ scheme }) =>
        scheme === DISABLED_SCHEME
            ? new FileDecoration(undefined, undefined, DISABLED_COLOR)
            : undefined,
};

export class GroupTree implements TreeDataProvider<TreeNode> {
    private readonly changeEmitter = new EventEmitter<void>();
    readonly onDidChangeTreeData = this.changeEmitter.event;

    constructor(private readonly service: GroupService) {}

    dispose(): void {
        this.changeEmitter.dispose();
    }

    refresh(): void {
        this.changeEmitter.fire();
    }

    getTreeItem(node: TreeNode): TreeItem {
        switch (node.type) {
            case "shared":
                return createSharedItem();
            case "folder":
                return createFolderItem(node.folder);
            case "problem":
                return createProblemItem(node.folder);
            case "group":
                return this.createGroupItem(node.group);
            case "pattern":
                return createPatternItem(node.group, node.view);
            case "add":
                return createAddItem(node);
        }
    }

    getChildren(node?: TreeNode): TreeNode[] {
        const { folders, shared } = this.service.getSnapshot();
        const toGroupNodes = (groups: readonly GroupView[]): TreeNode[] =>
            groups.map((group) => ({ type: "group", group }));
        const getFolderRows = (folder: FolderView): TreeNode[] =>
            folder.problem === undefined
                ? toGroupNodes(folder.groups)
                : [{ type: "problem", folder }];
        if (node === undefined) {
            if (!this.isMultiRoot()) {
                return [...folders.flatMap(getFolderRows), ...toGroupNodes(shared)];
            }
            // With nothing to list, stay empty so the welcome text shows.
            const isEmpty =
                getAllGroups(this.service.getSnapshot()).length === 0 &&
                folders.every(({ problem }) => problem === undefined);
            return isEmpty
                ? []
                : [
                      { type: "shared" },
                      ...folders.map((folder): TreeNode => ({ type: "folder", folder })),
                  ];
        }
        switch (node.type) {
            case "shared":
                return toGroupNodes(shared);
            case "folder":
                return getFolderRows(node.folder);
            case "group":
                return [
                    ...sortPatterns(node.group.patterns).map((view): TreeNode => ({
                        type: "pattern",
                        group: node.group,
                        view,
                    })),
                    { type: "add", group: node.group },
                ];
            case "problem":
            case "pattern":
            case "add":
                return [];
        }
    }

    getParent(node: TreeNode): TreeNode | undefined {
        if (node.type === "pattern" || node.type === "add") {
            return { type: "group", group: node.group };
        }
        if (!this.isMultiRoot() || node.type === "shared" || node.type === "folder") {
            return undefined;
        }
        if (node.type === "problem") {
            return { type: "folder", folder: node.folder };
        }
        const { scope } = node.group.target;
        if (scope.kind === "shared") {
            return { type: "shared" };
        }
        const folder = this.service
            .getSnapshot()
            .folders.find(({ folderUri }) => folderUri === scope.folderUri);
        return folder === undefined ? undefined : { type: "folder", folder };
    }

    private isMultiRoot(): boolean {
        return this.service.getSnapshot().folders.length > 1;
    }

    private createGroupItem(group: GroupView): TreeItem {
        const item = new TreeItem(group.target.name, TreeItemCollapsibleState.Expanded);
        item.id = `group:${getGroupKey(group.target)}`;
        item.contextValue = getGroupContext(group);
        item.description = describeGroupRow(group, this.isMultiRoot());
        item.checkboxState = {
            state: group.isHidden ? TreeItemCheckboxState.Checked : TreeItemCheckboxState.Unchecked,
            tooltip: getCheckboxTooltip(group),
            accessibilityInformation: { label: getCheckboxTooltip(group), role: "checkbox" },
        };
        return item;
    }
}

function createSharedItem(): TreeItem {
    const item = new TreeItem("Shared (all folders)", TreeItemCollapsibleState.Expanded);
    item.id = "shared";
    item.contextValue = "shared";
    item.iconPath = new ThemeIcon("root-folder");
    item.tooltip = "These groups are written to every folder of the workspace.";
    return item;
}

function createFolderItem({ folderUri, name }: FolderView): TreeItem {
    const item = new TreeItem(name, TreeItemCollapsibleState.Expanded);
    item.id = `folder:${folderUri}`;
    item.contextValue = "folder";
    item.iconPath = new ThemeIcon("folder");
    return item;
}

function createProblemItem({ folderUri, problem }: FolderView): TreeItem {
    const item = new TreeItem(problem ?? "", TreeItemCollapsibleState.None);
    item.id = `problem:${folderUri}`;
    item.contextValue = "problem";
    item.iconPath = new ThemeIcon("error");
    item.tooltip = `${problem ?? ""}\nClick to open the file.`;
    item.command = {
        command: "toggleExplorerFiles.openSettings",
        title: "Open Settings File",
        arguments: [folderUri],
    };
    return item;
}

function createAddItem(node: Extract<TreeNode, { type: "add" }>): TreeItem {
    const item = new TreeItem("Add pattern...", TreeItemCollapsibleState.None);
    item.id = `add:${getGroupKey(node.group.target)}`;
    item.contextValue = "add";
    item.iconPath = new ThemeIcon("add");
    item.tooltip = "Add files or folders to this group. Press Enter after each one.";
    item.command = {
        command: "toggleExplorerFiles.addPattern",
        title: "Add Patterns",
        arguments: [node],
    };
    return item;
}

function createPatternItem(group: GroupView, view: PatternView): TreeItem {
    const item = new TreeItem(view.pattern, TreeItemCollapsibleState.None);
    item.id = `pattern:${JSON.stringify([getGroupKey(group.target), view.pattern])}`;
    const isDisabled = view.status === "disabled";
    item.contextValue = isDisabled ? "pattern.disabled" : "pattern.enabled";
    item.description = describePatternRow(view);
    item.tooltip = getPatternTooltip(view);
    item.iconPath = new ThemeIcon(
        STATUS_ICON[view.status],
        isDisabled ? DISABLED_COLOR : undefined,
    );
    if (isDisabled) {
        item.resourceUri = Uri.from({ scheme: DISABLED_SCHEME, path: `/${view.pattern}` });
    }
    return item;
}
