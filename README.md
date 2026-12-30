# Toggle Explorer File Groups

Hide and show named groups of files and folders in the VS Code Explorer.

Put your tests, build output or config files in groups, then hide or show each group with one click.

![Checking groups in the panel on the right hides their files in the Explorer on the left, and the eye button shows them all again](images/demo.gif)

## Features

- **Named groups** that you hide and show separately, or all at once from the Explorer title.
- **Plain VS Code globs**, including `!` exceptions, for files and folders.
- **Saved in the project**, in `.vscode/settings.json`. Your user settings are never changed.
- **Multi-root workspaces**, with groups for one folder and shared groups for all of them.

## Get started

1. Click the eye button at the top right of an editor to open the groups panel. It opens in the
   secondary side bar, so the Explorer stays visible.
2. Select **New Group...** and name it, for example `Tests`.
3. Type a pattern such as `**/*.test.ts` and press Enter. Add as many as you like, then press Escape.
4. Check the group to hide its files. Uncheck it to show them again.

## Use

| To                          | Do this                                                                       |
| --------------------------- | ----------------------------------------------------------------------------- |
| Hide or show one group      | Check or uncheck it in the panel                                              |
| Hide or show all groups     | Click the eye in the Explorer title or the panel title                        |
| Add files from the Explorer | Right-click them and select **Add to Group...**                               |
| Add patterns                | Select **Add pattern...** at the end of a group                               |
| Pause one pattern           | Select **Disable Pattern** on its row; it stays in the list, but does nothing |

The eye shows everything if any group is hidden, and otherwise hides everything. **Show All Groups** and
**Hide All Groups** are also in the Command Palette, and you can give them keyboard shortcuts.

## Patterns

Patterns are [VS Code globs](https://code.visualstudio.com/docs/editor/glob-patterns), relative to the
workspace folder. Hiding a folder hides everything in it.

| Pattern           | Hides                                                                 |
| ----------------- | --------------------------------------------------------------------- |
| `**/*.test.ts`    | every test file                                                       |
| `**/dist`         | every folder (or file) named `dist`                                   |
| `docs/old`        | that one folder, at the top of the project                            |
| `src/[[]id[]].ts` | the file `src/[id].ts`: write a literal `[` as `[[]` and `]` as `[]]` |

Start a pattern with `!` to keep matching files visible. Such an exception beats every other exclude in
the folder, including those in your user settings.

## Multi-root workspaces

Each folder has its own groups, saved in that folder. A shared group is copied to every folder. If the
copies differ, the group says "not in sync" and offers a **Sync** button.

## How it works

Hiding a group adds its patterns to `files.exclude` in `.vscode/settings.json`, and showing it removes
them:

```jsonc
{
    "toggleExplorerFiles.groups": {
        "Tests": ["**/*.test.ts", { "pattern": "e2e", "enabled": false }], // "e2e" is disabled
    },
    "files.exclude": {
        "**/*.test.ts": true, // there while "Tests" is hidden
        "**/node_modules": true, // yours, never touched
    },
}
```

- Entries that match no group are never changed, and your comments and formatting are kept.
- An entry that matches a group belongs to it, whoever wrote it. If a project already has
  `"**/*.test.ts": true`, "Tests" shows as hidden, and unchecking it removes the entry.
- If an entry is set to `false`, hiding the group turns it on, and showing the group sets it back.

## Good to know

- **Hiding a group changes a project file.** If you commit `.vscode/settings.json`, check it before
  committing, or your teammates get the same files hidden.
- **Hidden files also leave search.** By default, VS Code applies `files.exclude` to search and to
  Quick Open (`Ctrl+P`) as well.

## Run locally

You need VS Code 1.145 or later, Node.js 24 or later, and pnpm.

```sh
git clone https://github.com/dylan-daniel/vscode-toggle-explorer-files.git
cd vscode-toggle-explorer-files
pnpm install
```

Then open the folder in VS Code and press `F5` to try the extension in a separate window, or build and
install it:

```sh
pnpm run package
code --install-extension dist/toggle-explorer-files.vsix
```

## Develop

`pnpm install` also sets up the Git hooks.

| Command            | Does                                                                  |
| ------------------ | --------------------------------------------------------------------- |
| `pnpm check`       | Runs formatting, lint, types, unit tests and the build                |
| `pnpm test:editor` | Runs tests inside VS Code; set `VSCODE_PATH` to use an installed copy |
| `pnpm run package` | Builds `dist/toggle-explorer-files.vsix`                              |
