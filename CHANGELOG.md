# Changelog

All notable changes to this project will be documented in this file. See [commit-and-tag-version](https://github.com/absolute-version/commit-and-tag-version) for commit guidelines.

## [2.2.0](https://github.com/vivekvjn/vscode-hg/compare/v2.1.0...v2.2.0) (2026-12-28)

See who last changed the line you are on, and file statuses that look like Git's.

### Before you update

- The end of the current line now shows who last changed it. To turn that off, set `hg.lineAnnotationEnabled` to `false`.
- Untracked files are now marked `U` instead of `?`, and files deleted without telling Mercurial `D` instead of `!`, as with Git.
- The setting `hg.decorations.enabled` is gone. To hide statuses, use VS Code's own `explorer.decorations.badges`, `explorer.decorations.colors` and `workbench.editor.decorations.*`.
- The setting `hg.pushPullBranch` is gone too, as it had no effect any more. Use `hg.pushPullScope`.

### What's new

- **Who changed this line**, such as `You, 2 weeks ago • Greet in French`. It appears as soon as you open a file, and is kept up to date after commits.
- **Add to .hgignore** from the menu of an untracked file.
- **Plain coloured letters** for the status of files in the Source Control view, which are easier to read than the old icons.
- The commit message box says which branch you are committing to, and how.

### Faster

- Moving around in large files with annotations on.
- Working out who changed a large file no longer holds up other commands.

### Fixed

- Commits made outside VS Code are noticed when only a subfolder of the repository is open.
- Files with a backslash in their name work on Linux and macOS.
- Incoming and outgoing changes are only counted while you use VS Code, and as often as `hg.autoInOutInterval` says.
- Dates in annotations could be a day early, and messages were cut off at a `|`.

## [2.1.0](https://github.com/vivekvjn/vscode-hg/compare/v2.0.5...v2.1.0) (2026-12-28)

The first release since 2022. It adds everything from versions 1.4 to 1.9.1 of the [original extension](https://github.com/mrcrowl/vscode-hg), many new features, and fixes for long-standing problems, most of all on Windows.

### Before you update

- VS Code 1.125 or newer is required.
- An `hg` process now stays running for each open repository, which makes most actions much faster. To go back to starting `hg` for every command, set `hg.commandMode` to `cli`.
- On Windows, close a repository's folder in VS Code before you move or delete it, or use `cli`.

### What's new

- **File status** in the explorer and on editor tabs. Turn it off with `hg.decorations.enabled`.
- **View all changes**, or a whole commit from the log, in one editor.
- **Revert selected lines** from the menu of the diff editor, or a whole change from the editor's margin.
- **Nested repositories and subrepositories** now work. Those listed in `.hgsub` open with their parent, unless you turn off `hg.detectSubrepos`.
- **Abort a merge** with a command.
- Mercurial's username is asked for if you haven't set one, instead of committing with a made-up one.
- A push with nothing to push now says so.

From the original extension:

- **Amend** the last commit.
- **Shelve** and unshelve changes.
- **Rebase** the current branch.
- **Purge** untracked files.
- **Annotations** that show who last changed a line, for the current line (`hg.lineAnnotationEnabled`) or the whole file.
- Files renamed in VS Code are renamed in Mercurial too.

### Faster

- Most commands no longer wait for `hg` to start.
- Staging a file is immediate.
- VS Code no longer waits for the extension while starting.

### Fixed

- Names and messages with accents and other non-English characters, especially on Windows.
- Changed lines in the editor's margin not updating on Windows.
- Discarding one file during a merge no longer discards the others.
- Pushing a new branch could hang, or push without waiting for your answer.
- Actions could be lost when several ran at once.
- Committing right after saving could miss the change.
- Mercurial is found where TortoiseHg and Homebrew install it on macOS.
- Clones from Windows paths, or from addresses that end in a slash, get the right folder name.
- Errors from **Push to...** and from bookmark changes are now shown.
- Comparing a renamed file right after staging it no longer shows an empty original.
- Changes to `.hgignore` are noticed with Mercurial 7.2.

### [2.0.5](https://github.com/vivekvjn/vscode-hg/compare/v2.0.4...v2.0.5) (2022-05-26)

### [2.0.4](https://github.com/vivekvjn/vscode-hg/compare/v2.0.2...v2.0.4) (2020-09-09)


### Bug Fixes

* assign correct encoding type ([8d34695](https://github.com/vivekvjn/vscode-hg/commit/8d34695dcaac3eae7e9bef2a20dbdce03eaa2b37))

### [2.0.3](https://github.com/vivekvjn/vscode-hg/compare/v2.0.2...v2.0.3) (2020-09-09)

## [2.0.1]

### Bug fix

- fix deprecated call to allocate Buffer()

## [2.0.0]

### What's New

- Upgraded VSCode Engine to 1.40.0

### Bug fix

- fix: correctly open conflicted files, diff view on click [#35](https://github.com/mrcrowl/vscode-hg/issues/35)

_Versions 1.4.0 to 1.9.1 are releases of the original extension, [mrcrowl/vscode-hg](https://github.com/mrcrowl/vscode-hg). Their changes are not in versions 2.0.0 to 2.0.5 of this fork, but are in every later version._

## [1.9.1]

### Bug Fix

- Fix: annotations now correctly identify the repository in multi-repo workspaces [#210](https://github.com/mrcrowl/vscode-hg/issues/210)

## [1.9.0]

### Bug Fix

- Fix: broken gutter diff on Windows [#198](https://github.com/mrcrowl/vscode-hg/issues/198)

## [1.8.0-v1.8.1]

### What's New

- Added support for `hg annotate` output [#117](https://github.com/mrcrowl/vscode-hg/issues/117). The `Line Annotation Enabled` setting will show output for `hg annotate` on the currently selected line(s). The `Toggle Annotations for This File` command shows `annotate` output for the whole file.
- When files are renamed in VS Code, `hg mv` is run automatically [#139](https://github.com/mrcrowl/vscode-hg/issues/139)

### Bug Fix

- Fix: status icons not showing
- Fix: open non-diff resources with vscode.open [#166](https://github.com/mrcrowl/vscode-hg/issues/166)
- Fix: extension respects a user declining dialog asking whether they want to push a new branch
- Fix: don't trigger refresh on temp file changes [#173](https://github.com/mrcrowl/vscode-hg/issues/173)

## [1.7.1]

### Bug fix

- Fix: gutter indicators stopped working with Visual Studio Code 1.48 [#158](https://github.com/mrcrowl/vscode-hg/issues/158)

## [1.7.0]

### What's New

- Added support for purge (deleting untracked files) [#100](https://github.com/mrcrowl/vscode-hg/issues/100)
- Added ability to revert a single change block [#68](https://github.com/mrcrowl/vscode-hg/issues/68)
- Improved update command by displaying "draft heads" and "public tip" [#116](https://github.com/mrcrowl/vscode-hg/issues/116)
- Added support for rebase [#113](https://github.com/mrcrowl/vscode-hg/issues/113)

### Bug fixes

- Fix: ignore secret changes on push [#37](https://github.com/mrcrowl/vscode-hg/issues/37)
- Fix: don't warn for multiple heads on push when using topic [#140](https://github.com/mrcrowl/vscode-hg/issues/140)
- Fix: hg version in non-english installs is now displayed correctly

## [1.6.0]

### What's New

- Added support for shelve/unshelve [#18](https://github.com/mrcrowl/vscode-hg/issues/18)
- UI offers to install Mercurial when installation not found [#79](https://github.com/mrcrowl/vscode-hg/issues/79)

### Bug fixes

- Fix: paths contain accented characters are now properly supported [#60](https://github.com/mrcrowl/vscode-hg/issues/60)
- Fix: hg clone command is available when no repo is open [#90](https://github.com/mrcrowl/vscode-hg/issues/90)
- Fix: don't prompt for repository when multiple repos open in workspace [#67](https://github.com/mrcrowl/vscode-hg/issues/67)
- Polish: standard VS Code icons are now used instead of custom icons [#101](https://github.com/mrcrowl/vscode-hg/issues/101), [#102](https://github.com/mrcrowl/vscode-hg/issues/102)

### Credits: [@incidentist](https://github.com/incidentist) and [@hdpoliveira](https://github.com/hdpoliveira)

## [1.5.1]

### Bug fixes (Thanks [@incidentist](https://github.com/incidentist) for these contributions)

- Fix for issue showing file history [#50](https://github.com/mrcrowl/vscode-hg/issues/50)
- Fix trouble resolving merges [#32](https://github.com/mrcrowl/vscode-hg/issues/32)
- Gutter indicators are now cleared after a commit (or another repository change) [#54](https://github.com/mrcrowl/vscode-hg/issues/54)

## [1.5.0]

### What's New (Thanks [@incidentist](https://github.com/incidentist) for this contribution)

- Amend commits are now supported [#30](https://github.com/mrcrowl/vscode-hg/issues/30)

## [1.4.0]

### Bug fixes (HT [@incidentist](https://github.com/incidentist) for fixing these)

- Prevent colors interferring with hg output [#39](https://github.com/mrcrowl/vscode-hg/issues/39)
- Fix locale-related crash in hg 5.4 [#80](https://github.com/mrcrowl/vscode-hg/issues/80)

## [1.3.0]

### Bug fix

- Fixed bug caused by API change in vscode v1.31 [#65](https://github.com/mrcrowl/vscode-hg/issues/65)

## [1.2.2-3]

### Bug fix

- Fixed slow multi-file Hg operations (such as stage/add file)

### What's New

- Added "multi-root ready" keyword, as requested by VS Code Team [#29](https://github.com/mrcrowl/vscode-hg/issues/29)

## [1.2.1]

### Bug fix

- Restored missing gutter indicators that were lost in v1.2.0 [#31](https://github.com/mrcrowl/vscode-hg/issues/31)

## [1.2.0]

### What's New

- Support for multiple source control providers. Hg should now play nicely alongside Git and other source control providers [#29](https://github.com/mrcrowl/vscode-hg/issues/29), [#26](https://github.com/mrcrowl/vscode-hg/issues/26), [#24](https://github.com/mrcrowl/vscode-hg/issues/24)
- Support for multiple folder workspaces (insiders) [#29](https://github.com/mrcrowl/vscode-hg/issues/29)

### Bug fix

- Fixed missing commands from window title area (open file/open changes)

## [1.1.7]

### Bug fix

- Fixed missing commands from command palette (due to extension authoring changes in vscode 1.16)

## [1.1.5]

### Bug fixes

- Changeset descriptions were being truncated at the first colon in "Hg: Log" and "Hg: View File History..." commands [#20](https://github.com/mrcrowl/vscode-hg/issues/20)
- Fixed conflict with blackbox logging extension (thanks [@ajansveld](https://github.com/ajansveld)) [#14](https://github.com/mrcrowl/vscode-hg/issues/14)

## [1.1.3]

### What's New

- [Bookmarks](https://www.mercurial-scm.org/wiki/Bookmarks) support

  - You can now choose between named-branches or bookmarks.
  - Set `"hg.useBookmarks": true` for bookmarks.
  - New supporting commands:
    - Set Bookmark
    - Remove Bookmark
  - Also affects: update / push / pull / autoInOut
  - See [#10](https://github.com/mrcrowl/vscode-hg/issues/10) for complete details.

- Auto update after pull: `hg.autoUpdate` [#15](https://github.com/mrcrowl/vscode-hg/issues/15)
  - On by default

Shoutout to [ajansveld](https://github.com/ajansveld) for the ideas and help with testing these new features.

### Changes to settings

- The new `hg.autoUpdate` setting is on by default.
- New setting `hg.pushPullScope` replaces `hg.pushPullBranch` (which is now deprecated) but remains for backwards compatibility. Using `hg.pushPullScope` affects both named-branches and bookmarks modes.

## [1.0.7]

### What's New

- Faster commits. The outgoing/incoming check is now separate from the commit.
- New setting `hg.pushPullBranch` controls which branch(es) will be pushed/pulled [#8](https://github.com/mrcrowl/vscode-hg/issues/8)
  - `all`: all branches (this is the default)
  - `current`: only the current branch
  - `default`: only the default branch
- `hg.autoInOut` setting and status-bar display respects `hg.pushPullBranch`
- Spinning icon while pushing/pulling.

## [1.0.5-6]

### What's New

- Improvements to commandMode `server` reliability.
- Marketplace category change --> SCM Providers [PR #5]

## [1.0.4]

### What's New

- If you have staged files when you rollback a commit, then all files from the rolled-back commit become staged too.
- Attempt to fix issue with non-ascii commit messages encoding. [Issue #4](https://github.com/mrcrowl/vscode-hg/issues/4)

### Change to defaults

- Default HGENCODING is now utf-8, unless an existing environment variable exists.

## [1.0.3]

### What's New

- The context menu commands "Open Changes" and "Open File" now work with multiple selections in source control.
- These commands are also available in each group-level context menu (e.g. Changes or Staged Changes).

### Change to defaults

- `cli` is now the default commandMode. Although `server` is faster, it occasionally causes hangs.
- I will attempt to track down the cause of the hangs before reverting this change.
- In the meantime, if you prefer `server`, you'll need to add a user-setting.

### Bug Fixes

- When using Undo/Rollback to undo a commit, the last commit message is properly restored.

## [1.0.2]

### What's New

- A commit including missing files now prompts for these to be deleted before committing.
- With `hg.autoInOut` enabled, the status is shown as a tick when there are no incoming/outgoing changesets.
- With `hg.autoInOut` enabled, the status bar tooltip shows when the next check time will be.
- Problems with push/pull operations now show an error indicator on the status bar.

### Bug Fixes

- Rollback/Undo now updates the count of outgoing commits immediately.
- When you attempt to pull with no default path configured, the option to 'Open hgrc' now works from the error prompt.
- With `hg.autoInOut` disabled, the incoming count is no longer shown after you commit.
