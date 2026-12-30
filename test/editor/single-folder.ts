import assert from "node:assert/strict";

import { commands, extensions, Uri, window, workspace } from "vscode";

import { escapePath } from "../../src/core/pattern";
import type { GroupService } from "../../src/types";
import {
    eventually,
    EXTENSION_ID,
    findGroup,
    getFolder,
    getService,
    getSettingsUri,
    getVisibleFiles,
    inFolder,
    readSettings,
    writeSettings,
} from "./helpers";

const ALL = ["dist/out.js", "src/[id].ts", "src/a.test.ts", "src/a.ts", "src/keep.test.ts"];
const without = (...names: string[]) => ALL.filter((name) => !names.includes(name));

export function defineSingleFolderTests(): void {
    describe("single folder", () => {
        let service: GroupService;
        const target = inFolder(0, "Tests");

        before(async () => {
            service = await getService();
        });

        it("registers every declared command", async () => {
            const manifest = extensions.getExtension(EXTENSION_ID)?.packageJSON as {
                contributes: { commands: { command: string }[] };
            };
            const registered = new Set(await commands.getCommands());
            const missing = manifest.contributes.commands.filter(
                ({ command }) => !registered.has(command),
            );
            assert.deepEqual(missing, []);
        });

        it("creates settings.json, hides the files and shows them again", async () => {
            assert.equal(await readSettings(0), undefined);
            await service.createGroup(target, ["**/*.test.ts"]);
            const shown = await readSettings(0);
            assert.deepEqual(await getVisibleFiles(), ALL);

            await service.hideGroup(target);
            await eventually(async () => {
                assert.deepEqual(
                    await getVisibleFiles(),
                    without("src/a.test.ts", "src/keep.test.ts"),
                );
            });

            await service.showGroup(target);
            assert.equal(await readSettings(0), shown);
            await eventually(async () => {
                assert.deepEqual(await getVisibleFiles(), ALL);
            });
        });

        it("honours an exception added while hidden", async () => {
            await service.hideGroup(target);
            await service.addPatterns(target, ["!src/keep.test.ts"]);
            await eventually(async () => {
                assert.deepEqual(await getVisibleFiles(), without("src/a.test.ts"));
            });
            await service.removePattern(target, "!src/keep.test.ts");
            await service.showGroup(target);
        });

        it("skips a disabled pattern until it is enabled again", async () => {
            const both = inFolder(0, "Both");
            await service.createGroup(both, ["**/*.test.ts", "dist"]);
            await service.hideGroup(both);
            await service.setPatternDisabled(both, "dist", true);
            assert.equal(findGroup(service, both)?.patterns[1]?.status, "disabled");
            await eventually(async () => {
                assert.deepEqual(
                    await getVisibleFiles(),
                    without("src/a.test.ts", "src/keep.test.ts"),
                );
            });
            await service.setPatternDisabled(both, "dist", false);
            await eventually(async () => {
                assert.deepEqual(await getVisibleFiles(), ["src/[id].ts", "src/a.ts"]);
            });
            await service.deleteGroup(both);
        });

        it("hides exactly the file an escaped path names", async () => {
            const literal = inFolder(0, "Literal");
            await service.createGroup(literal, [escapePath("src/[id].ts")]);
            await service.hideGroup(literal);
            await eventually(async () => {
                assert.deepEqual(await getVisibleFiles(), without("src/[id].ts"));
            });
            await service.deleteGroup(literal);
        });

        for (const pattern of ["src", "src/", "**/src", "**/src/"]) {
            it(`hides a whole folder with ${pattern}`, async () => {
                const folder = inFolder(0, "Folder");
                await service.createGroup(folder, [pattern]);
                await service.hideGroup(folder);
                await eventually(async () => {
                    assert.deepEqual(await getVisibleFiles(), ["dist/out.js"]);
                });
                await service.deleteGroup(folder);
                await eventually(async () => {
                    assert.deepEqual(await getVisibleFiles(), ALL);
                });
            });
        }

        it("hides and shows all through the commands", async () => {
            await service.createGroup(inFolder(0, "Build"), ["dist"]);
            await commands.executeCommand("toggleExplorerFiles.hideAll");
            assert.equal(service.getSnapshot().isAnyHidden, true);
            await eventually(async () => {
                assert.deepEqual(await getVisibleFiles(), ["src/[id].ts", "src/a.ts"]);
            });
            await commands.executeCommand("toggleExplorerFiles.showAll");
            assert.equal(service.getSnapshot().isAnyHidden, false);
            await service.deleteGroup(inFolder(0, "Build"));
        });

        it("notices entries removed by hand", async () => {
            const before = await readSettings(0);
            await service.hideGroup(target);
            await writeSettings(0, before ?? "");
            await eventually(() => {
                assert.equal(findGroup(service, target)?.isHidden, false);
            });
        });

        it("adopts entries that are already on, and removes them when shown", async () => {
            await writeSettings(
                0,
                `{
    "toggleExplorerFiles.groups": { "Tests": ["**/*.test.ts"] },
    "files.exclude": { "**/*.test.ts": true, "mine": true }
}`,
            );
            await eventually(() => {
                assert.equal(findGroup(service, target)?.isHidden, true);
            });
            await commands.executeCommand("toggleExplorerFiles.showAll");
            assert.match((await readSettings(0)) ?? "", /"files.exclude": \{\s*"mine": true\s*\}/);
            await eventually(async () => {
                assert.deepEqual(await getVisibleFiles(), ALL);
            });
        });

        it("hides again after someone set the entry to false", async () => {
            const withValue = (value: boolean) => `{
    "toggleExplorerFiles.groups": { "Tests": ["**/*.test.ts"] },
    "files.exclude": { "**/*.test.ts": ${String(value)} }
}`;
            await writeSettings(0, withValue(false));
            await eventually(() => {
                assert.equal(findGroup(service, target)?.patterns[0]?.status, "shown");
            });
            await service.hideGroup(target);
            assert.equal(await readSettings(0), withValue(true));
            await eventually(async () => {
                assert.ok(!(await getVisibleFiles()).includes("src/a.test.ts"));
            });
            // Changed by someone else while the group is hidden.
            await writeSettings(0, withValue(false));
            await eventually(() => {
                assert.equal(findGroup(service, target)?.isHidden, false);
            });
            await service.hideGroup(target);
            assert.equal(await readSettings(0), withValue(true));
            await service.showGroup(target);
            assert.equal(await readSettings(0), withValue(false));
        });

        it("refuses to write a broken or unsaved settings file", async () => {
            const good = (await readSettings(0)) ?? "";
            await writeSettings(0, "{ broken");
            await assert.rejects(service.hideGroup(target));
            assert.equal(await readSettings(0), "{ broken");
            await writeSettings(0, good);
            await eventually(() => {
                assert.equal(service.getSnapshot().folders[0]?.problem, undefined);
            });

            const document = await workspace.openTextDocument(getSettingsUri(0));
            const editor = await window.showTextDocument(document);
            await eventually(() => {
                assert.equal(document.getText(), good);
            });
            await editor.edit((edit) => {
                edit.insert(document.positionAt(good.length), "\n");
            });
            await assert.rejects(service.hideGroup(target), /unsaved changes/);
            assert.equal(await readSettings(0), good);
            await commands.executeCommand("workbench.action.files.revert");
            await service.hideGroup(target);
            await service.showGroup(target);
        });

        it("never writes user settings", () => {
            const inspected = workspace.getConfiguration("files", null).inspect("exclude");
            assert.equal(inspected?.globalValue, undefined);
        });

        it("opens the panel", async () => {
            await commands.executeCommand("toggleExplorerFiles.groups.focus");
            await commands.executeCommand(
                "vscode.open",
                Uri.joinPath(getFolder(0).uri, "src/a.ts"),
            );
        });
    });
}
