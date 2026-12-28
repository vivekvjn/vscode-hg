# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, please open an [issue](https://github.com/vivekvjn/vscode-hg/issues) first so we can agree on the approach.

## Getting set up

The easiest way is the dev container, which has Node, pnpm, Mercurial and everything the tests need. Open the repository in VS Code and run **Dev Containers: Reopen in Container**.

Without it, install Node 26, [pnpm](https://pnpm.io) and [Mercurial](https://www.mercurial-scm.org), then run `pnpm install`.

Press <kbd>F5</kbd> to start a second VS Code window with the extension loaded. It opens a small project made for trying things out, in `.playground/project`, with:

- a change of every kind that isn't committed yet, and a shelved one
- commits to push to and pull from `.playground/server`, which give you two heads to merge
- branches to merge: `feature/docs` merges cleanly and `feature/polite` has a conflict
- a closed branch, a tag, a bookmark and a subrepository

Your changes there stay until you start with **Run Extension (new playground)** from the **Run and Debug** view, which makes a new one.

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
| `test/`                            | Automated tests, which use real repositories in temporary folders                      |
| `scripts/playground.mts`           | Makes the project that <kbd>F5</kbd> opens                                             |
| `scripts/manual-tests/`            | PowerShell scripts that set up repositories for trying out incoming changes on Windows |
| `package.json`, `package.nls.json` | Commands, menus and settings, and their English text                                   |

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
pnpm run release              # updates the version and drafts the changelog
```

The draft lists commit messages. Rewrite it for people who use the extension: what is new, what is fixed, and what to know before updating. Then commit it as `chore(release): 2.1.0`, with the new version in place of `2.1.0` here and below, and open a pull request.

When CI has passed, build the `.vsix` file and try it with **Extensions: Install from VSIX...**. Then merge, tag, publish to the [Marketplace](https://marketplace.visualstudio.com/items?itemName=vivekvijayan.hg), and create a GitHub release with the same notes:

```sh
pnpm run package              # builds hg-2.1.0.vsix
git push origin release:main
git tag -s v2.1.0 -m v2.1.0 release
git push origin v2.1.0
gh workflow run publish.yml -f tag=v2.1.0
gh release create v2.1.0 hg-2.1.0.vsix --title 2.1.0 --notes-file notes.md
```

The [Publish workflow](.github/workflows/publish.yml) builds the tagged version and publishes it. It needs no token, as the `vivekvijayan` publisher has a Trusted Publishing policy on the [Marketplace](https://marketplace.visualstudio.com/manage) that allows this workflow in the `marketplace` environment.
