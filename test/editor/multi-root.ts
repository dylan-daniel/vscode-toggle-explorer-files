import assert from "node:assert/strict";

import { workspace } from "vscode";

import type { GroupService, GroupTarget } from "../../src/types";
import {
    eventually,
    findGroup,
    getService,
    getVisibleFiles,
    inFolder,
    readSettings,
    writeSettings,
} from "./helpers";

const SHARED: GroupTarget = { scope: { kind: "shared" }, name: "Tests" };

async function assertHiddenIn(folders: readonly string[]): Promise<void> {
    await eventually(async () => {
        const visible = await getVisibleFiles();
        for (const name of ["frontend", "backend"]) {
            assert.equal(!visible.includes(`${name}/src/a.test.ts`), folders.includes(name), name);
        }
    });
}

export function defineMultiRootTests(): void {
    describe("multi-root workspace", () => {
        let service: GroupService;

        before(async () => {
            service = await getService();
        });

        it("keeps a folder's group to that folder", async () => {
            const own = inFolder(0, "Own");
            await service.createGroup(own, ["**/*.test.ts"]);
            await service.hideGroup(own);
            await assertHiddenIn(["frontend"]);
            assert.equal(await readSettings(1), undefined);
            await service.deleteGroup(own);
            await assertHiddenIn([]);
        });

        it("writes a shared group to every folder", async () => {
            await service.createGroup(SHARED, ["**/*.test.ts"]);
            await service.hideGroup(SHARED);
            await assertHiddenIn(["frontend", "backend"]);
            assert.equal(await readSettings(0), await readSettings(1));
            assert.equal(findGroup(service, SHARED)?.isInSync, true);
            await service.showGroup(SHARED);
            await assertHiddenIn([]);
        });

        it("notices a folder that differs, and syncs it on request", async () => {
            await service.hideGroup(SHARED);
            await writeSettings(1, "{}\n");
            await eventually(() => {
                assert.equal(findGroup(service, SHARED)?.isInSync, false);
            });
            assert.equal(await readSettings(1), "{}\n");
            await service.syncSharedGroup(SHARED);
            assert.equal(findGroup(service, SHARED)?.isInSync, true);
            await assertHiddenIn(["frontend", "backend"]);
        });

        it("writes no folder when one of them is broken", async () => {
            const first = await readSettings(0);
            const second = (await readSettings(1)) ?? "";
            await writeSettings(1, "{ broken");
            await assert.rejects(service.showGroup(SHARED));
            assert.equal(await readSettings(0), first);
            await writeSettings(1, second);
        });

        it("never writes the workspace file", async () => {
            assert.ok(workspace.workspaceFile);
            const text = new TextDecoder().decode(
                await workspace.fs.readFile(workspace.workspaceFile),
            );
            assert.deepEqual(Object.keys(JSON.parse(text) as object), ["folders"]);
        });
    });
}
