import Mocha from "mocha";
import { workspace } from "vscode";

import { defineMultiRootTests } from "./multi-root";
import { defineSingleFolderTests } from "./single-folder";

/** Called by VS Code inside the extension host. */
export function run(): Promise<void> {
    const mocha = new Mocha({ ui: "bdd", timeout: 20_000 });
    mocha.suite.emit("pre-require", globalThis, "", mocha);
    if ((workspace.workspaceFolders?.length ?? 0) > 1) {
        defineMultiRootTests();
    } else {
        defineSingleFolderTests();
    }
    return new Promise((resolve, reject) => {
        mocha.run((failures) => {
            if (failures === 0) {
                resolve();
            } else {
                reject(new Error(`${String(failures)} editor tests failed`));
            }
        });
    });
}
