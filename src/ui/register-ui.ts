import { commands, Disposable, TreeItemCheckboxState, window } from "vscode";

import type { GroupService } from "../types";
import { registerCommands, runAction } from "./commands";
import { disabledRowDecorations, GroupTree } from "./group-tree";
import { getAllGroups } from "./presentation";

/** Builds the panel, the commands, and the Explorer and editor buttons. */
export function registerUi(service: GroupService): Disposable {
    const tree = new GroupTree(service);
    const view = window.createTreeView("toggleExplorerFiles.groups", {
        treeDataProvider: tree,
        manageCheckboxStateManually: true,
        showCollapseAll: true,
    });

    const updateContext = (): void => {
        const snapshot = service.getSnapshot();
        const hasGroups = getAllGroups(snapshot).length > 0;
        void commands.executeCommand("setContext", "toggleExplorerFiles.hasGroups", hasGroups);
        void commands.executeCommand(
            "setContext",
            "toggleExplorerFiles.isAnyHidden",
            snapshot.isAnyHidden,
        );
    };

    const update = (): void => {
        tree.refresh();
        updateContext();
    };

    const togglePanel = async (): Promise<void> => {
        if (view.visible) {
            await commands.executeCommand("workbench.action.closeAuxiliaryBar");
        } else {
            // Leave the cursor in the editor the button was clicked in.
            await commands.executeCommand("toggleExplorerFiles.groups.focus", {
                preserveFocus: true,
            });
        }
    };

    const onCheckbox = view.onDidChangeCheckboxState(async ({ items }) => {
        for (const [node, state] of items) {
            if (node.type === "group") {
                const { group } = node;
                await runAction(() =>
                    state === TreeItemCheckboxState.Checked
                        ? service.hideGroup(group.target)
                        : service.showGroup(group.target),
                );
            }
        }
        // A failed action changes nothing, so reset the checkbox to the truth.
        tree.refresh();
    });

    update();
    return Disposable.from(
        view,
        tree,
        onCheckbox,
        window.registerFileDecorationProvider(disabledRowDecorations),
        commands.registerCommand("toggleExplorerFiles.togglePanel", () => runAction(togglePanel)),
        service.onDidChange(update),
        ...registerCommands(service),
    );
}
