# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, please open an [issue](https://github.com/vivekvjn/vscode-hg/issues) first so we can agree on the approach.

## Getting set up

The easiest way is the dev container, which has Node, pnpm, Mercurial and everything the tests need. Open the repository in VS Code and run **Dev Containers: Reopen in Container**.

Without it, install Node 26, [pnpm](https://pnpm.io) and [Mercurial](https://www.mercurial-scm.org), then run `pnpm install`.

Press <kbd>F5</kbd> to start a second VS Code window with the extension loaded.

| Command                      | What it does                                                     |
| ---------------------------- | ---------------------------------------------------------------- |
| `pnpm test`                  | Runs the tests in a downloaded copy of VS Code                   |
| `pnpm run test:headless`     | The same without a display, such as in the dev container (Linux) |
| `pnpm run coverage:headless` | The same, and writes a coverage report to `coverage/`            |
| `pnpm run lint`              | Checks the source with ESLint                                    |
| `pnpm run format`            | Formats the source with Prettier                                 |
| `pnpm run package`           | Builds a `.vsix` file, for **Extensions: Install from VSIX...**  |

Each pull request's CI run also has a built `.vsix` to download, named `vsix`.

## Finding your way around

| Path                               | What is there                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `src/main.ts`                      | Finds `hg` and starts everything                                                       |
| `src/model.ts`                     | Finds, opens and closes repositories                                                   |
| `src/repository.ts`                | One open repository: its status, groups of changes and operations                      |
| `src/hg.ts`                        | Runs `hg` and reads its output                                                         |
| `src/hgserve.ts`                   | The command server, which keeps an `hg` process running                                |
| `src/commands.ts`                  | The commands listed in `package.json`                                                  |
| `src/interaction.ts`               | Messages, prompts and pickers                                                          |
| `src/annotations.ts`               | Who last changed each line                                                             |
| `src/test/`                        | Automated tests, which use real repositories in temporary folders                      |
| `scripts/manual-tests/`            | PowerShell scripts that set up repositories for trying out incoming changes on Windows |
| `package.json`, `package.nls.json` | Commands, menus and settings, and their English text                                   |

The tests are in `src/test/` because that is where VS Code's extension template and tools expect them. They are left out of the packaged extension.

## Making a change

- Add a test that fails without your change.
- If you add a command or setting, put its text in `package.nls.json`. Add settings to the table in the README.
- Write commit messages as [Conventional Commits](https://www.conventionalcommits.org), such as `fix: refresh after a rebase`. A Git hook checks this, and the changelog is made from them.
- Keep each commit to one logical change. Fold later fixes into the commit they belong to.
- [Sign your commits](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-commits), as `main` only accepts signed ones.

CI checks linting, formatting and packaging, and runs the tests on Linux and Windows. All of it has to pass.

## For maintainers

### Merging

`main` has a linear history of signed commits. GitHub's merge buttons don't keep the signatures, so once CI has passed, rebase the branch on `main` if needed and fast-forward from the command line:

```sh
git push origin my-branch:main
```

GitHub then marks the pull request as merged.

### Releasing

Fetch only this repository's tags. With the original extension's tags as well, the changelog starts from the wrong version. If you have it as a remote, add it with `git remote add --no-tags`.

```sh
git switch -c release main
pnpm run release              # updates the version and changelog, commits and tags
git push --no-follow-tags -u origin release
```

Open a pull request. When CI has passed, push the same commit to `main` along with its tag, then publish to the [Marketplace](https://marketplace.visualstudio.com/items?itemName=vivekvijayan.hg). Use the new version in place of `2.1.0`:

```sh
git push --no-follow-tags origin release:main
git push origin v2.1.0
pnpm run package              # builds hg-2.1.0.vsix
pnpm exec vsce publish --packagePath hg-2.1.0.vsix
```

Try the `.vsix` file with **Extensions: Install from VSIX...** before publishing it. Publishing needs access to the `vivekvijayan` publisher: run `pnpm exec vsce login vivekvijayan` once first.
