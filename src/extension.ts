import type { ExtensionContext } from "vscode";

import { FolderGroupService } from "./service/folder-group-service";
import type { GroupService } from "./types";

/** Returns the service so the in-editor tests can drive it. */
export async function activate(context: ExtensionContext): Promise<GroupService> {
    const service = new FolderGroupService(context.workspaceState);
    context.subscriptions.push(service);
    await service.refresh();
    return service;
}
