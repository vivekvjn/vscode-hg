<div align="center">

<img src="icon.png" alt="" width="96" />

# Mercurial for VS Code

**Use Mercurial in VS Code the way you would use Git.**<br />
Commit, compare, branch and merge without leaving the editor.

[![CI](https://github.com/vivekvjn/vscode-hg/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vivekvjn/vscode-hg/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/vivekvjn/vscode-hg/badges/coverage.json)](https://github.com/vivekvjn/vscode-hg/actions/workflows/ci.yml)

[Install](https://marketplace.visualstudio.com/items?itemName=vivekvijayan.hg) · [Getting started](#getting-started) · [Features](#features) · [Settings](#settings) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

</div>

![Changed files in the Source Control view, next to a side-by-side comparison of one of them](images/changes.png)

## Getting started

1. **Install [Mercurial](https://www.mercurial-scm.org).** The extension runs your own `hg`, so your configuration and extensions keep working.
2. **Install [this extension](https://marketplace.visualstudio.com/items?itemName=vivekvijayan.hg)** from the Marketplace, or run `code --install-extension vivekvijayan.hg`. If you have the original one (`mrcrowl.hg`), disable it, as both use the same commands.
3. **Open a folder with a repository.** Your changes appear in the Source Control view.

Starting from scratch? Run **Hg: Initialize Repository (Hg)**. If `hg` isn't found, set `hg.path` to where it is.

## Features

### Review everything in one place

View all your changes, or a whole commit from the log, in one editor. Changed your mind about part of it? Revert a whole change, or only the lines you select.

![All changed files in one editor](images/all-changes.png)

### See what changed, and who changed it

Files show their status in the explorer and on their tabs, and changed lines are marked in the margin. Turn on `hg.lineAnnotationEnabled` to see who last changed the current line, or run **Hg: Toggle annotations for this file** to see it for every line.

![File statuses in the explorer, and the author of the current line](images/explorer.png)

### Switch branches from the status bar

Click the branch name to choose another branch or a tag. If you prefer bookmarks, turn on `hg.useBookmarks`.

![Choosing a branch from the status bar](images/change-branch.gif)

### And the rest of your workflow

|                       |                                                                                |
| --------------------- | ------------------------------------------------------------------------------ |
| **Commit**            | Stage files, commit, amend, and undo the last commit                           |
| **Sync**              | Push and pull, with counts of incoming and outgoing commits in the status bar  |
| **Combine work**      | Merge branches, bookmarks and heads, resolve conflicts, and rebase             |
| **Set work aside**    | Shelve and unshelve changes, purge untracked files, or add them to `.hgignore` |
| **Look back**         | Browse the log of a file, a branch or the whole repository                     |
| **Many repositories** | Work with several at once, including nested ones and subrepositories           |

Find every command in the Command Palette by typing `Hg`.

## Settings

The defaults suit most people. To change them, search for `hg.` in the VS Code settings.

| Setting                     | Default    | What it does                                                                                                                                  |
| --------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `hg.enabled`                | `true`     | Turns the extension on or off.                                                                                                                |
| `hg.path`                   | `null`     | Where `hg` is, if it isn't found automatically.                                                                                               |
| `hg.commandMode`            | `"server"` | How `hg` is run: `server` or `cli`. More below.                                                                                               |
| `hg.useBookmarks`           | `false`    | Uses [bookmarks](https://www.mercurial-scm.org/wiki/Bookmarks) instead of [named branches](https://www.mercurial-scm.org/wiki/NamedBranches). |
| `hg.pushPullScope`          | `"all"`    | What to push and pull: `all`, `current` or `default`. More below.                                                                             |
| `hg.allowPushNewBranches`   | `true`     | Pushes new branches without asking first.                                                                                                     |
| `hg.autoUpdate`             | `true`     | Updates to the latest commit after pulling, like `hg pull --update`.                                                                          |
| `hg.autoInOut`              | `true`     | Counts incoming and outgoing commits.                                                                                                         |
| `hg.autoInOutInterval`      | `180`      | Seconds between those counts.                                                                                                                 |
| `hg.autoRefresh`            | `true`     | Refreshes when files change. When off, use **Hg: Refresh**.                                                                                   |
| `hg.countBadge`             | `"all"`    | Files counted on the Source Control icon: `all`, `tracked` (leaves out untracked files) or `off`.                                             |
| `hg.decorations.enabled`    | `true`     | Shows the status of files in the explorer and on editor tabs.                                                                                 |
| `hg.lineAnnotationEnabled`  | `false`    | Shows who last changed the current line, at the end of it.                                                                                    |
| `hg.detectSubrepos`         | `true`     | Also opens the subrepositories listed in `.hgsub`.                                                                                            |
| `hg.ignoreMissingHgWarning` | `false`    | Hides the warning shown when `hg` can't be found.                                                                                             |

`hg.pushPullBranch` still works but is deprecated. Use `hg.pushPullScope`.

<details>
<summary><b>How <code>hg</code> is run</b></summary>

Starting `hg` takes longer than most commands do. With `server`, one `hg` process per open repository stays running as a [command server](https://www.mercurial-scm.org/wiki/CommandServer), which is many times faster. With `cli`, each command starts a new process. Commands that can take long, such as commit, push and pull, always do.

On Windows, a folder can't be moved or deleted while a server is running in it. Close the folder in VS Code first, or use `cli`.

</details>

<details>
<summary><b>What is pushed and pulled</b></summary>

| `hg.pushPullScope` | With named branches       | With bookmarks                |
| ------------------ | ------------------------- | ----------------------------- |
| `all`              | All branches              | All bookmarks                 |
| `current`          | Only the current branch   | Only the active bookmark      |
| `default`          | Only the `default` branch | Only bookmarks on that branch |

The counts in the status bar follow this setting too.

</details>

## Help

Found a bug or missing something? [Open an issue](https://github.com/vivekvjn/vscode-hg/issues). For a bug, include your versions of VS Code and Mercurial, and what **Hg: Show hg output** shows.

Want to help build it? Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

This is a maintained fork of [mrcrowl/vscode-hg](https://github.com/mrcrowl/vscode-hg), and includes everything up to its version 1.9.1. The original is by [mrcrowl](https://github.com/mrcrowl), [incidentist](https://github.com/incidentist) and [hdpoliveira](https://github.com/hdpoliveira), and builds on VS Code's Git extension.

Thanks also to [ajansveld](https://github.com/ajansveld), [hoffmael](https://github.com/hoffmael), [nioh-wiki](https://github.com/nioh-wiki), [joaomoreno](https://github.com/joaomoreno), [nsgundy](https://github.com/nsgundy), [KristjanTammekivi](https://github.com/KristjanTammekivi), [Marcelotsvaz](https://github.com/Marcelotsvaz) and [gd4Ark](https://github.com/gd4Ark).

Licensed under the [MIT License](LICENSE.txt).
