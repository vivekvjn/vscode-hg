/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ben Crowl. All rights reserved.
 *  Original Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import {
  Uri,
  commands,
  TextDocument,
  EndOfLine,
  env,
  Disposable,
  window,
  workspace,
  OutputChannel,
  Range,
  WorkspaceEdit,
  Position,
  SourceControlResourceState,
  SourceControlResourceGroup,
  TextDocumentShowOptions,
  ViewColumn,
  TextEditor,
} from 'vscode';
import {
  Ref,
  RefType,
  Path,
  LogEntryOptions,
  ShelveOptions,
  Hg,
  Commit,
  HgError,
  HgErrorCodes,
  IFileStatus,
  CommitDetails,
  Revision,
  Bookmark,
} from './hg';
import { Model } from './model';
import {
  Resource,
  Status,
  CommitOptions,
  CommitScope,
  MergeStatus,
  LogEntriesOptions,
  Repository,
} from './repository';
import { FileAnnotationController } from './annotations';
import * as path from 'path';
import * as os from 'os';
import {
  WorkingDirectoryGroup,
  StagingGroup,
  MergeGroup,
  UntrackedGroup,
  ConflictGroup,
  isResourceGroup,
} from './resourceGroups';
import {
  interaction,
  BranchExistsAction,
  WarnScenario,
  CommitSources,
  DefaultRepoNotConfiguredAction,
  LogMenuAPI,
} from './interaction';
import { humanise } from './humanise';
import { partition } from './util';
import * as nls from 'vscode-nls';
import typedConfig from './config';
import { toHgUri } from './uri';
import { LineChange, applyLineChanges, revertSelectedLines } from './diff';

const localize = nls.loadMessageBundle();

interface Command {
  commandId: string;
  key: string;
  method: Function;
  options: CommandOptions;
}

interface CommandOptions {
  repository?: boolean;
}

const Commands: Command[] = [];

function command(commandId: string, options: CommandOptions = {}): Function {
  return (_target: any, key: string, descriptor: any) => {
    if (!(typeof descriptor.value === 'function')) {
      throw new Error('not supported');
    }

    Commands.push({ commandId, key, method: descriptor.value, options });
  };
}

function fileNameOf(resource: Resource): string {
  return path.basename(resource.resourceUri.fsPath);
}

/** The menu of a group passes the group, and that of files passes those. */
function expandGroup(
  args: (Resource | SourceControlResourceGroup)[],
): Resource[] {
  const [group] = args;
  return args.length === 1 && isResourceGroup(group)
    ? (group.resourceStates as Resource[])
    : (args as Resource[]);
}

/** What to pass to hg for a revision that was picked. */
function revisionOf(ref: Ref): string | undefined {
  return ref.type === RefType.Commit ? ref.commit : ref.name;
}

export class CommandCenter {
  private model: Model;
  private disposables: Disposable[];
  private fileAnnotationsController: FileAnnotationController;

  constructor(
    private hg: Hg,
    model: Model,
    private outputChannel: OutputChannel,
  ) {
    this.model = model;

    this.disposables = Commands.map(({ commandId, key, method, options }) => {
      const command = this.createCommand(key, method, options);

      return commands.registerCommand(commandId, command);
    });
    this.fileAnnotationsController = new FileAnnotationController(hg, model);
    this.disposables.push(this.fileAnnotationsController);
  }

  @command('hg.refresh', { repository: true })
  async refresh(repository: Repository): Promise<void> {
    await repository.status();
  }

  @command('hg.openResource')
  async openResource(resource: Resource): Promise<void> {
    await this._openResource(resource, undefined, true, false);
  }

  private async _openResource(
    resource: Resource,
    preview?: boolean,
    preserveFocus?: boolean,
    preserveSelection?: boolean,
  ): Promise<void> {
    const left = this.getLeftResource(resource);
    const right = this.getRightResource(resource);
    const title = this.getTitle(resource);

    if (!right) {
      // TODO
      console.error('oh no');
      return;
    }

    const opts: TextDocumentShowOptions = {
      preserveFocus,
      preview,
      viewColumn: ViewColumn.Active,
    };

    const activeTextEditor = window.activeTextEditor;

    // Check if active text editor has same path as other editor. we cannot compare via
    // URI.toString() here because the schemas can be different. Instead we just go by path.
    if (
      preserveSelection &&
      activeTextEditor &&
      activeTextEditor.document.uri.path === right.path
    ) {
      opts.selection = activeTextEditor.selection;
    }

    if (!left) {
      await commands.executeCommand('vscode.open', right, opts, title);
    } else {
      await commands.executeCommand<void>(
        'vscode.diff',
        left,
        right,
        title,
        opts,
      );
    }
  }

  private getLeftResource(resource: Resource): Uri | undefined {
    switch (resource.status) {
      case Status.MODIFIED:
        return toHgUri(resource.original, '.');

      case Status.RENAMED:
        if (resource.renameResourceUri) {
          return toHgUri(resource.original, '.');
        }
        return undefined;

      case Status.ADDED:
      case Status.IGNORED:
      case Status.DELETED:
      case Status.MISSING:
      case Status.UNTRACKED:
      case Status.CLEAN:
        return undefined;
    }
  }

  private getRightResource(resource: Resource): Uri | undefined {
    if (resource.isConflict) {
      return toHgUri(resource.resourceUri, 'p2()');
    }

    switch (resource.status) {
      case Status.DELETED:
        return toHgUri(resource.resourceUri, '.');

      case Status.ADDED:
      case Status.IGNORED:
      case Status.MODIFIED:
      case Status.RENAMED:
      case Status.UNTRACKED:
      case Status.CLEAN:
        return resource.resourceUri;

      case Status.MISSING:
        return undefined;
    }
  }

  private getTitle(resource: Resource): string {
    const basename = fileNameOf(resource);
    if (resource.isConflict) {
      return `${basename} (local <-> other)`;
    }

    switch (resource.status) {
      case Status.MODIFIED:
      case Status.ADDED:
        return `${basename} (Working Directory)`;

      case Status.RENAMED:
        return `${basename} (Renamed)`;

      case Status.DELETED:
        return `${basename} (Deleted)`;
    }

    return '';
  }

  @command('hg.clone')
  async clone(): Promise<void> {
    const url = await interaction.inputRepoUrl();
    if (!url) {
      return;
    }

    const parentPath = await interaction.inputCloneParentPath();
    if (!parentPath) {
      return;
    }

    const clonePromise = this.hg.clone(url, parentPath);
    interaction.statusCloning(clonePromise);

    const repositoryPath = await clonePromise;
    const openClonedRepo = await interaction.promptOpenClonedRepo();
    if (openClonedRepo) {
      commands.executeCommand('vscode.openFolder', Uri.file(repositoryPath));
    }
  }

  @command('hg.init')
  async init(): Promise<void> {
    const homeUri = Uri.file(os.homedir());
    const defaultUri =
      workspace.workspaceFolders && workspace.workspaceFolders.length > 0
        ? Uri.file(workspace.workspaceFolders[0].uri.fsPath)
        : homeUri;

    const result = await window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri,
      openLabel: localize('init repo', 'Initialize Repository'),
    });

    if (!result || result.length === 0) {
      return;
    }

    const uri = result[0];

    if (homeUri.toString().startsWith(uri.toString())) {
      const yes = localize('create repo', 'Initialize Repository');
      const answer = await window.showWarningMessage(
        localize(
          'are you sure',
          "This will create an Hg repository in '{0}'. Are you sure you want to continue?",
          uri.fsPath,
        ),
        yes,
      );

      if (answer !== yes) {
        return;
      }
    }

    const path = uri.fsPath;
    await this.hg.init(path);
    await this.model.tryOpenRepository(path);

    // await this.model.init();
  }

  @command('hg.close', { repository: true })
  async close(repository: Repository): Promise<void> {
    this.model.close(repository);
  }

  @command('hg.openhgrc', { repository: true })
  async openhgrc(repository: Repository): Promise<void> {
    let hgrcPath = await repository.hgrcPathIfExists();
    if (!hgrcPath) {
      hgrcPath = await repository.createHgrc();
    }

    const hgrcUri = Uri.file(hgrcPath);
    commands.executeCommand('vscode.open', hgrcUri);
  }

  @command('hg.openFiles')
  openFiles(
    ...resources: (Resource | SourceControlResourceGroup)[]
  ): Promise<void> {
    return this.openFile(...expandGroup(resources));
  }

  @command('hg.openFile')
  async openFile(
    arg?: Resource | Uri,
    ...resourceStates: SourceControlResourceState[]
  ): Promise<void> {
    const preserveFocus = arg instanceof Resource;

    let uris: Uri[] | undefined;

    if (arg instanceof Uri) {
      uris = [arg];
    } else {
      let resource = arg;

      if (!(resource instanceof Resource)) {
        // can happen when called from a keybinding
        resource = this.getSCMResource();
      }

      if (resource) {
        uris = ([resource, ...resourceStates] as Resource[]).map(
          (r) => r.resourceUri,
        );
      } else if (window.activeTextEditor) {
        uris = [window.activeTextEditor.document.uri];
      }
    }

    if (!uris) {
      return;
    }

    const activeTextEditor = window.activeTextEditor;

    for (const uri of uris) {
      const opts: TextDocumentShowOptions = {
        preserveFocus,
        preview: false,
        viewColumn: ViewColumn.Active,
      };

      let document;
      try {
        document = await workspace.openTextDocument(uri);
      } catch (error) {
        await commands.executeCommand<void>('vscode.open', uri, opts);
        continue;
      }

      // Check if active text editor has same path as other editor. we cannot compare via
      // URI.toString() here because the schemas can be different. Instead we just go by path.
      if (activeTextEditor && activeTextEditor.document.uri.path === uri.path) {
        // preserve not only selection but also visible range
        opts.selection = activeTextEditor.selection;
        const previousVisibleRanges = activeTextEditor.visibleRanges;
        const editor = await window.showTextDocument(document, opts);
        editor.revealRange(previousVisibleRanges[0]);
      } else {
        await window.showTextDocument(document, opts);
      }
    }
  }

  @command('hg.openChange')
  async openChange(
    ...args: (Resource | SourceControlResourceGroup)[]
  ): Promise<void> {
    const resources = expandGroup(args);
    const preview = resources.length === 1 ? undefined : false;
    for (const resource of resources) {
      await this._openResource(resource, preview, true, false);
    }
  }

  @command('hg.openFileFromUri')
  async openFileFromUri(uri?: Uri): Promise<void> {
    const resource = this.getSCMResource(uri);

    if (!resource) {
      return;
    }

    return await this.openFile(resource);
  }

  @command('hg.openChangeFromUri')
  async openChangeFromUri(uri?: Uri): Promise<void> {
    const resource = this.getSCMResource(uri);

    if (!resource) {
      return;
    }

    return await this._openResource(resource);
  }

  @command('hg.addAll', { repository: true })
  async addAll(repository: Repository): Promise<void> {
    return await repository.add();
  }

  @command('hg.add')
  async add(...resourceStates: SourceControlResourceState[]): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) => r.resourceGroup instanceof UntrackedGroup,
      ),
      (repository, uris) => repository.add(...uris),
    );
  }

  @command('hg.ignore')
  async ignore(...resourceStates: SourceControlResourceState[]): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) => r.resourceGroup instanceof UntrackedGroup,
      ),
      (repository, uris) => repository.ignore(...uris),
    );
  }

  @command('hg.forget')
  async forget(...resourceStates: SourceControlResourceState[]): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) => r.resourceGroup instanceof WorkingDirectoryGroup,
      ),
      (repository, uris) => repository.forget(...uris),
    );
  }

  @command('hg.stage')
  async stage(...resourceStates: SourceControlResourceState[]): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) =>
          r.resourceGroup instanceof WorkingDirectoryGroup ||
          r.resourceGroup instanceof MergeGroup,
      ),
      (repository, uris) => repository.stage(...uris),
    );
  }

  @command('hg.stageAll', { repository: true })
  async stageAll(repository: Repository): Promise<void> {
    await repository.stage();
  }

  @command('hg.revertChange')
  async revertChange(
    uri: Uri,
    changes: LineChange[],
    index: number,
  ): Promise<void> {
    const textEditor = window.visibleTextEditors.filter(
      (e) => e.document.uri.toString() === uri.toString(),
    )[0];

    if (!textEditor) {
      return;
    }

    await this._revertChanges(textEditor, [
      ...changes.slice(0, index),
      ...changes.slice(index + 1),
    ]);
  }

  private async _revertChanges(
    textEditor: TextEditor,
    changes: LineChange[],
  ): Promise<void> {
    const modifiedDocument = textEditor.document;
    const modifiedUri = modifiedDocument.uri;

    if (modifiedUri.scheme !== 'file') {
      return;
    }

    const originalUri = toHgUri(modifiedUri, '.');
    const originalDocument = await workspace.openTextDocument(originalUri);
    const result = applyLineChanges(
      originalDocument,
      modifiedDocument,
      changes,
    );
    await this.replaceText(textEditor, result);
  }

  /** Replaces all of the text and saves it, without moving the cursor. */
  private async replaceText(
    textEditor: TextEditor,
    text: string,
  ): Promise<void> {
    const { document, selections, visibleRanges } = textEditor;
    const edit = new WorkspaceEdit();
    edit.replace(
      document.uri,
      new Range(
        new Position(0, 0),
        document.lineAt(document.lineCount - 1).range.end,
      ),
      text,
    );
    await workspace.applyEdit(edit);
    await document.save();

    textEditor.selections = selections;
    textEditor.revealRange(visibleRanges[0]);
  }

  @command('hg.revertSelectedRanges')
  async revertSelectedRanges(): Promise<void> {
    const textEditor = window.activeTextEditor;
    if (!textEditor || textEditor.document.uri.scheme !== 'file') {
      return;
    }

    const { document, selections } = textEditor;
    const repository = this.model.getRepository(document.uri);
    if (!repository) {
      return;
    }

    const resource = repository.findTrackedResourceByUri(document.uri);
    const original = resource ? resource.original : document.uri;
    try {
      await repository.showBytes('.', original.fsPath);
    } catch (e) {
      // a new file has nothing to go back to
      await interaction.informNoChangesToRevert();
      return;
    }

    const originalDocument = await workspace.openTextDocument(
      toHgUri(original, '.'),
    );
    const isSelected = (line: number) =>
      selections.some(({ start, end }) => {
        // selecting whole lines ends at the start of the next one
        const last =
          end.character === 0 && end.line > start.line
            ? end.line
            : end.line + 1;
        return line > start.line && line <= last;
      });
    const lines = (d: TextDocument) => d.getText().split(/\r?\n/);
    const reverted = revertSelectedLines(
      lines(originalDocument),
      lines(document),
      isSelected,
    ).join(document.eol === EndOfLine.CRLF ? '\r\n' : '\n');

    if (reverted === document.getText()) {
      await interaction.informNoChangesToRevert();
      return;
    }
    await this.replaceText(textEditor, reverted);
  }

  @command('hg.viewGroupChanges')
  async viewGroupChanges(group: SourceControlResourceGroup): Promise<void> {
    await this.openAllChanges(group.label, group.resourceStates as Resource[]);
  }

  @command('hg.viewAllChanges', { repository: true })
  async viewAllChanges(repository: Repository): Promise<void> {
    await this.openAllChanges(localize('all changes', 'All Changes'), [
      ...repository.conflictGroup.resources,
      ...repository.mergeGroup.resources,
      ...repository.stagingGroup.resources,
      ...repository.workingDirectoryGroup.resources,
    ]);
  }

  private async openAllChanges(
    title: string,
    resources: Resource[],
  ): Promise<void> {
    if (!resources.length) {
      await interaction.informNoChangesToView();
      return;
    }

    await commands.executeCommand(
      'vscode.changes',
      `Hg: ${title}`,
      resources.map((r) => {
        const isGone =
          r.status === Status.DELETED || r.status === Status.MISSING;
        const isNew =
          r.status === Status.UNTRACKED ||
          (r.status === Status.ADDED && !r.renameResourceUri);
        return [
          r.resourceUri,
          isNew ? undefined : toHgUri(r.original, '.'),
          isGone ? undefined : r.resourceUri,
        ];
      }),
    );
  }

  private async viewCommit(
    repository: Repository,
    commit: CommitDetails,
  ): Promise<void> {
    const parent = commit.parent1 ? commit.parent1.hash : 'null';
    await commands.executeCommand(
      'vscode.changes',
      `${commit.hash.slice(0, 12)} - ${commit.message.split('\n')[0]}`,
      commit.files.map((file) => {
        const uri = repository.toUri(file.rename || file.path);
        const isNew = file.status === 'A' && !file.rename;
        return [
          uri,
          isNew ? undefined : toHgUri(repository.toUri(file.path), parent),
          file.status === 'R' ? undefined : toHgUri(uri, commit.hash),
        ];
      }),
    );
  }

  @command('hg.markResolved')
  async markResolved(
    ...resourceStates: SourceControlResourceState[]
  ): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) =>
          r.resourceGroup instanceof ConflictGroup &&
          r.mergeStatus === MergeStatus.UNRESOLVED,
      ),
      (repository, uris) => repository.resolve(uris, { mark: true }),
    );
  }

  @command('hg.resolveAgain')
  async resolve(
    ...resourceStates: SourceControlResourceState[]
  ): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) =>
          r.resourceGroup instanceof ConflictGroup &&
          r.mergeStatus === MergeStatus.UNRESOLVED,
      ),
      (repository, uris) => repository.resolve(uris),
    );
  }

  @command('hg.unresolve')
  async unresolve(
    ...resourceStates: SourceControlResourceState[]
  ): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) =>
          r.resourceGroup instanceof MergeGroup &&
          r.mergeStatus !== MergeStatus.UNRESOLVED,
      ),
      (repository, uris) => repository.unresolve(uris),
    );
  }

  @command('hg.unstage')
  async unstage(
    ...resourceStates: SourceControlResourceState[]
  ): Promise<void> {
    await this.runByRepository(
      this.selectResources(
        resourceStates,
        (r) => r.resourceGroup instanceof StagingGroup,
      ),
      (repository, uris) => repository.unstage(...uris),
    );
  }

  @command('hg.unstageAll', { repository: true })
  async unstageAll(repository: Repository): Promise<void> {
    return await repository.unstage();
  }

  @command('hg.clean')
  async clean(...resourceStates: SourceControlResourceState[]): Promise<void> {
    const resources = this.selectResources(
      resourceStates,
      (r) => r.isDirtyStatus,
    );
    const [added, discarded] = partition(
      resources,
      (r) => r.status === Status.ADDED,
    );
    if (
      discarded.length > 0 &&
      !(await interaction.confirmDiscardChanges(
        discarded.map(fileNameOf),
        added.map(fileNameOf),
      ))
    ) {
      return;
    }

    await this.runByRepository(resources, (repository, uris) =>
      repository.clean(...uris),
    );
  }

  @command('hg.cleanAll', { repository: true })
  async cleanAll(repository: Repository): Promise<void> {
    if (await interaction.confirmDiscardAllChanges()) {
      await repository.cleanAll();
    }
  }

  @command('hg.purgeFiles', { repository: true })
  async purgeFiles(repository: Repository): Promise<void> {
    return this._purge(repository.untrackedGroup.resources);
  }

  @command('hg.purgeAll', { repository: true })
  async purgeAll(repository: Repository): Promise<void> {
    if (await interaction.confirmDeleteUntrackedAndIgnored()) {
      return await repository.purgeAll();
    }
  }

  @command('hg.purge')
  async purge(...resourceStates: SourceControlResourceState[]): Promise<void> {
    await this._purge(
      this.selectResources(
        resourceStates,
        (r) => r.resourceGroup instanceof UntrackedGroup,
      ),
    );
  }

  private async _purge(resources: Resource[]): Promise<void> {
    if (
      resources.length > 0 &&
      (await interaction.confirmDeleteFiles(resources.map(fileNameOf)))
    ) {
      await this.runByRepository(resources, (repository, uris) =>
        repository.purge(...uris),
      );
    }
  }

  private async smartCommit(
    repository: Repository,
    getCommitMessage: () => Promise<string | undefined>,
    opts: CommitOptions = {},
  ): Promise<boolean> {
    // the file watcher may be off, or not have caught up
    await repository.status();

    // validate no conflicts
    const numConflictResources = repository.conflictGroup.resources.length;
    if (numConflictResources > 0) {
      interaction.warnResolveConflicts();
      return false;
    }

    const isMergeCommit =
      repository.repoStatus && repository.repoStatus.isMerge;
    if (isMergeCommit) {
      // merge-commit
      opts.scope = CommitScope.ALL;
    } else {
      // validate non-merge commit
      const numWorkingResources =
        repository.workingDirectoryGroup.resources.length;
      const numStagingResources = repository.stagingGroup.resources.length;
      if (opts.scope === undefined) {
        if (numStagingResources > 0) {
          opts.scope = CommitScope.STAGED_CHANGES;
        } else {
          opts.scope = CommitScope.CHANGES;
        }
      }

      if (opts.scope === CommitScope.CHANGES) {
        const missingResources =
          repository.workingDirectoryGroup.resources.filter(
            (r) => r.status === Status.MISSING,
          );
        if (missingResources.length > 0) {
          const missingFilenames = missingResources.map((r) =>
            repository.mapResourceToWorkspaceRelativePath(r),
          );
          const deleteConfirmed =
            await interaction.confirmDeleteMissingFilesForCommit(
              missingFilenames,
            );
          if (!deleteConfirmed) {
            return false;
          }
          await this.forget(...missingResources);
        }
      }

      if (
        (numWorkingResources === 0 && numStagingResources === 0) || // no changes
        (opts.scope === CommitScope.STAGED_CHANGES &&
          numStagingResources === 0) || // no staged changes
        (opts.scope === CommitScope.CHANGES && numWorkingResources === 0) // no working directory changes
      ) {
        interaction.informNoChangesToCommit();
        return false;
      }
    }

    const message = await getCommitMessage();

    if (!message) {
      // TODO@joao: show modal dialog to confirm empty message commit
      return false;
    }

    try {
      await repository.commit(message, opts);
    } catch (e) {
      if (
        !(e instanceof HgError) ||
        e.hgErrorCode !== HgErrorCodes.NoUserNameConfigured
      ) {
        throw e;
      }

      const username = await interaction.inputUsername();
      if (!username) {
        return false;
      }
      await repository.setUsername(username);
      await repository.commit(message, opts);
    }

    return true;
  }

  private async commitWithAnyInput(
    repository: Repository,
    opts?: CommitOptions,
  ): Promise<void> {
    const message = repository.sourceControl.inputBox.value;
    const getCommitMessage = async () => {
      let _message: string | undefined = message;

      if (!_message) {
        let value: string | undefined = undefined;

        if (opts && opts.amend) {
          value = await repository.getLastCommitMessage();
        }

        const branchName = repository.headShortName;
        let placeHolder: string;

        if (branchName) {
          placeHolder = localize(
            'commitMessageWithHeadLabel2',
            "Message (commit on '{0}')",
            branchName,
          );
        } else {
          placeHolder = localize('commit message', 'Commit message');
        }

        _message = await window.showInputBox({
          value: value,
          placeHolder: placeHolder,
          prompt: localize(
            'provide commit message',
            'Please provide a commit message',
          ),
          ignoreFocusOut: true,
        });
      }

      return _message;
    };
    const didCommit = await this.smartCommit(
      repository,
      getCommitMessage,
      opts,
    );

    if (message && didCommit) {
      repository.sourceControl.inputBox.value = '';
    }
  }

  @command('hg.commit', { repository: true })
  async commit(repository: Repository): Promise<void> {
    await this.commitWithAnyInput(repository);
  }

  @command('hg.commitAmend', { repository: true })
  async commitAmend(repository: Repository): Promise<void> {
    await this.commitWithAnyInput(repository, { amend: true });
  }

  @command('hg.commitWithInput', { repository: true })
  async commitWithInput(repository: Repository): Promise<void> {
    const didCommit = await this.smartCommit(
      repository,
      async () => repository.sourceControl.inputBox.value,
    );

    if (didCommit) {
      repository.sourceControl.inputBox.value = '';
    }
  }

  @command('hg.commitStaged', { repository: true })
  async commitStaged(repository: Repository): Promise<void> {
    await this.commitWithAnyInput(repository, {
      scope: CommitScope.STAGED_CHANGES,
    });
  }

  @command('hg.commitStagedAmend', { repository: true })
  async commitStagedAmend(repository: Repository): Promise<void> {
    await this.commitWithAnyInput(repository, {
      scope: CommitScope.STAGED_CHANGES,
      amend: true,
    });
  }

  @command('hg.commitAll', { repository: true })
  async commitAll(repository: Repository): Promise<void> {
    await this.commitWithAnyInput(repository, {
      scope: CommitScope.ALL_WITH_ADD_REMOVE,
    });
  }

  @command('hg.commitAllAmend', { repository: true })
  async commitAllAmend(repository: Repository): Promise<void> {
    await this.commitWithAnyInput(repository, {
      scope: CommitScope.ALL_WITH_ADD_REMOVE,
      amend: true,
    });
  }

  private focusScm() {
    commands.executeCommand('workbench.view.scm');
  }

  @command('hg.undoRollback', { repository: true })
  async undoRollback(repository: Repository): Promise<void> {
    try {
      const rollback = await repository.rollback(true); // dry-run
      if (await interaction.confirmRollback(rollback)) {
        await repository.rollback(false, rollback); // real-thing

        if (rollback.kind === 'commit' && rollback.commitDetails) {
          repository.sourceControl.inputBox.value =
            rollback.commitDetails.message;
          this.focusScm();
        }
      }
    } catch (e) {
      if (
        e instanceof HgError &&
        e.hgErrorCode === HgErrorCodes.NoRollbackInformationAvailable
      ) {
        await interaction.warnNoRollback();
      }
    }
  }

  private async checkThenWarnOutstandingMergeOrUnclean(
    repository: Repository,
    scenario: WarnScenario,
  ): Promise<boolean> {
    if (
      (await interaction.checkThenWarnOutstandingMerge(repository)) ||
      (await interaction.checkThenWarnUnclean(repository, scenario))
    ) {
      this.focusScm();
      return true;
    }
    return false;
  }

  @command('hg.update', { repository: true })
  async update(repository: Repository): Promise<void> {
    const useBookmarks = typedConfig.useBookmarks;

    if (
      !useBookmarks &&
      (await this.checkThenWarnOutstandingMergeOrUnclean(
        repository,
        WarnScenario.Update,
      ))
    ) {
      return;
    }

    const { isClean, repoStatus } = repository;
    const uncleanBookmarks =
      useBookmarks && (!isClean || (repoStatus && repoStatus.isMerge));

    const refs = await repository.getUpdateCandidates(
      useBookmarks,
      uncleanBookmarks,
    );

    if (uncleanBookmarks && refs.length === 0) {
      this.checkThenWarnOutstandingMergeOrUnclean(
        repository,
        WarnScenario.Update,
      );
      return;
    }

    const placeHolder = `Select a ${
      useBookmarks ? 'bookmark' : 'branch/tag'
    } to update to: ${
      uncleanBookmarks
        ? '(only showing local bookmarks while working directory unclean)'
        : ''
    }`;
    const choice = await interaction.pickRevision(refs, placeHolder);
    const ref = choice && revisionOf(choice);
    if (ref) {
      await repository.update(ref);
    }
  }

  @command('hg.branch', { repository: true })
  async branch(repository: Repository): Promise<void> {
    const result = await interaction.inputBranchName();
    if (!result) {
      return;
    }

    const name = result.replace(
      /^\.|\/\.|\.\.|~|\^|:|\/$|\.lock$|\.lock\/|\\|\*|\s|^\s*$|\.$/g,
      '-',
    );
    try {
      await repository.branch(name);
    } catch (e) {
      if (
        e instanceof HgError &&
        e.hgErrorCode === HgErrorCodes.BranchAlreadyExists
      ) {
        const action = await interaction.warnBranchAlreadyExists(name);
        if (action === BranchExistsAction.Reopen) {
          await repository.branch(name, { allowBranchReuse: true });
        } else if (action === BranchExistsAction.UpdateTo) {
          await repository.update(name);
        }
      }
    }
  }

  private async getPathsOrWarn(
    repository: Repository,
    push: boolean,
  ): Promise<Path[] | undefined> {
    const paths = await repository.getPaths();
    if (paths.length > 0) {
      return paths;
    }

    const action = await interaction.warnNoPaths(push);
    if (action === DefaultRepoNotConfiguredAction.OpenHGRC) {
      commands.executeCommand('hg.openhgrc');
    }
    return undefined;
  }

  @command('hg.pull', { repository: true })
  async pull(repository: Repository): Promise<void> {
    if (!(await this.getPathsOrWarn(repository, false))) {
      return;
    }

    const pullOptions = await repository.createPullOptions();
    await repository.pull(pullOptions);
  }

  @command('hg.mergeAbort', { repository: true })
  async mergeAbort(repository: Repository): Promise<void> {
    if (await interaction.confirmAbortMerge()) {
      await repository.mergeAbort();
    }
  }

  @command('hg.mergeWithLocal', { repository: true })
  async mergeWithLocal(repository: Repository): Promise<void> {
    if (
      await this.checkThenWarnOutstandingMergeOrUnclean(
        repository,
        WarnScenario.Merge,
      )
    ) {
      return;
    }

    const otherHeads = await repository.getHeads({ excludeSelf: true });
    const placeholder = localize(
      'choose head',
      'Choose head to merge into working directory:',
    );
    const head = await interaction.pickHead(otherHeads, placeholder);
    if (head) {
      return await this.doMerge(repository, head.hash, head.branch);
    }
  }

  @command('hg.mergeHeads', { repository: true })
  async mergeHeads(repository: Repository): Promise<void> {
    if (
      await this.checkThenWarnOutstandingMergeOrUnclean(
        repository,
        WarnScenario.Merge,
      )
    ) {
      return;
    }

    if (!typedConfig.useBookmarks) {
      const { currentBranch } = repository;
      if (!currentBranch) {
        return;
      }

      const otherBranchHeads = await repository.getHeads({
        branch: currentBranch.name,
        excludeSelf: true,
      });
      if (otherBranchHeads.length === 0) {
        // 1 head
        interaction.warnMergeOnlyOneHead(currentBranch.name);
        return;
      } else if (otherBranchHeads.length === 1) {
        // 2 heads
        const [otherHead] = otherBranchHeads;
        return await this.doMerge(repository, otherHead.hash);
      } else {
        // 3+ heads
        const placeHolder = localize(
          'choose branch head',
          'Branch {0} has {1} heads. Choose which to merge:',
          currentBranch.name,
          otherBranchHeads.length + 1,
        );
        const head = await interaction.pickHead(otherBranchHeads, placeHolder);
        if (head) {
          return await this.doMerge(repository, head.hash);
        }
      }
    } else {
      const otherHeads = await repository.getHeads({ excludeSelf: true });
      if (otherHeads.length === 0) {
        // 1 head
        interaction.warnMergeOnlyOneHead();
        return;
      } else {
        // 2+ heads
        const placeHolder = localize(
          'choose head',
          'Choose head to merge with:',
        );
        const head = await interaction.pickHead(otherHeads, placeHolder);
        if (head) {
          return await this.doMerge(repository, head.hash);
        }
      }
    }
  }

  @command('hg.rebaseCurrentBranch', { repository: true })
  public async rebaseCurrentBranch(repository: Repository): Promise<void> {
    if (
      await this.checkThenWarnOutstandingMergeOrUnclean(
        repository,
        WarnScenario.Rebase,
      )
    ) {
      return;
    }

    const refs = await repository.getUpdateCandidates(false, false);

    const choice = await interaction.pickRevision(refs, 'Select a destination');
    const ref = choice && revisionOf(choice);
    if (!ref) {
      return;
    }
    const result = await repository.rebaseCurrentBranch(ref);
    if (result.unresolvedCount > 0) {
      interaction.warnUnresolvedFiles(result.unresolvedCount);
    }
  }

  @command('hg.rebaseAbort', { repository: true })
  public async rebaseAbort(repository: Repository): Promise<void> {
    await repository.rebaseAbort();
  }

  @command('hg.rebaseContinue', { repository: true })
  public async rebaseContinue(repository: Repository): Promise<void> {
    await repository.rebaseContinue();
  }

  @command('hg.shelve', { repository: true })
  public async shelve(repository: Repository): Promise<void> {
    const options: ShelveOptions = {};
    const shelveName = await interaction.inputShelveName();
    if (shelveName) {
      options.name = shelveName;
    }
    return repository.shelve(options);
  }

  private async pickAndUnshelve(
    repository: Repository,
    options: { keep?: boolean } = {},
  ): Promise<void> {
    const shelve = await interaction.pickShelve(await repository.getShelves());
    if (shelve) {
      await repository.unshelve({ name: shelve.name, ...options });
    }
  }

  @command('hg.unshelve', { repository: true })
  public async unshelve(repository: Repository): Promise<void> {
    await this.pickAndUnshelve(repository);
  }

  @command('hg.unshelveKeep', { repository: true })
  public async unshelveKeep(repository: Repository): Promise<void> {
    await this.pickAndUnshelve(repository, { keep: true });
  }

  @command('hg.unshelveAbort', { repository: true })
  public async unshelveAbort(repository: Repository): Promise<void> {
    await repository.unshelveAbort();
  }

  @command('hg.unshelveContinue', { repository: true })
  public async unshelveContinue(repository: Repository): Promise<void> {
    await repository.unshelveContinue();
  }

  private async doMerge(
    repository: Repository,
    otherRevision: string,
    otherBranchName?: string,
  ) {
    try {
      const result = await repository.merge(otherRevision);
      const { currentBranch } = repository;

      if (result.unresolvedCount > 0) {
        interaction.warnUnresolvedFiles(result.unresolvedCount);
      } else if (currentBranch) {
        const defaultMergeMessage = await humanise.describeMerge(
          currentBranch.name!,
          otherBranchName,
        );
        const didCommit = await this.smartCommit(
          repository,
          async () =>
            await interaction.inputCommitMessage('', defaultMergeMessage),
        );

        if (didCommit) {
          repository.sourceControl.inputBox.value = '';
        }
      }
    } catch (e) {
      if (
        e instanceof HgError &&
        e.hgErrorCode === HgErrorCodes.UntrackedFilesDiffer &&
        e.hgFilenames
      ) {
        interaction.errorUntrackedFilesDiffer(e.hgFilenames);
        return;
      }

      throw e;
    }
  }

  private async validateBookmarkPush(repository: Repository): Promise<boolean> {
    const pushPullScope = typedConfig.pushPullScope;
    if (pushPullScope === 'current') {
      if (repository.activeBookmark) {
        return true;
      }
      interaction.warnNoActiveBookmark();
      return false;
    }

    // 'all' or 'default'
    const nonDistinctHeadHashes =
      await repository.getHashesOfNonDistinctBookmarkHeads(
        pushPullScope === 'default',
      );
    if (nonDistinctHeadHashes.length > 0) {
      interaction.warnNonDistinctHeads(nonDistinctHeadHashes);
      return false;
    }
    return true;
  }

  private async validateBranchPush(repository: Repository): Promise<boolean> {
    const branch = repository.pushPullBranchName;
    const multiHeadBranchNames =
      await repository.getBranchNamesWithMultipleHeads(branch);
    if (multiHeadBranchNames.length === 1) {
      const [branch] = multiHeadBranchNames;
      interaction.warnBranchMultipleHeads(branch);
      return false;
    } else if (multiHeadBranchNames.length > 1) {
      interaction.warnMultipleBranchMultipleHeads(multiHeadBranchNames);
      return false;
    }

    return true;
  }

  @command('hg.push', { repository: true })
  async push(repository: Repository): Promise<void> {
    // check for branches with 2+ heads
    const validated = typedConfig.useBookmarks
      ? await this.validateBookmarkPush(repository)
      : await this.validateBranchPush(repository);

    if (validated) {
      const pushOptions = await repository.createPushOptions();
      await repository.push(undefined, pushOptions);
    }
  }

  @command('hg.pushTo', { repository: true })
  async pushTo(repository: Repository): Promise<void> {
    const paths = await this.getPathsOrWarn(repository, true);
    if (!paths) {
      return;
    }

    const chosenPath = await interaction.pickRemotePath(paths);
    if (chosenPath) {
      const pushOptions = await repository.createPushOptions();
      await repository.push(chosenPath, pushOptions);
    }
  }

  createLogMenuAPI(repository: Repository): LogMenuAPI {
    return {
      getRepoName: () => repository.repoName,
      getBranchName: () =>
        repository.currentBranch && repository.currentBranch.name,
      getCommitDetails: (revision: string) =>
        repository.getCommitDetails(revision),
      getLogEntries: (options: LogEntriesOptions) =>
        repository.getLogEntries(options),
      diffToLocal: (_file: IFileStatus, _commit: CommitDetails) => {
        // do nothing.
      },
      diffToParent: (file: IFileStatus, commit: CommitDetails) =>
        this.diffFile(repository, commit.parent1, commit, file),
      viewCommit: (commit: CommitDetails) =>
        this.viewCommit(repository, commit),
    };
  }

  @command('hg.log', { repository: true })
  async log(repository: Repository): Promise<void> {
    await interaction.presentLogSourcesMenu(
      this.createLogMenuAPI(repository),
      typedConfig.useBookmarks,
    );
  }

  private presentLog(
    repository: Repository,
    source: CommitSources,
    options: LogEntryOptions,
  ): Promise<void> {
    return interaction.presentLogMenu(
      source,
      options,
      typedConfig.useBookmarks,
      this.createLogMenuAPI(repository),
    );
  }

  @command('hg.logBranch', { repository: true })
  async logBranch(repository: Repository): Promise<void> {
    await this.presentLog(repository, CommitSources.Branch, { branch: '.' });
  }

  @command('hg.copyHash')
  async copyHash(hash: string): Promise<void> {
    await env.clipboard.writeText(hash);
  }

  @command('hg.logRev', { repository: true })
  async logRev(repository: Repository, rev: string): Promise<void> {
    const commit = await repository.getCommitDetails(rev);
    const selectedFile = await interaction.presentCommitDetails(
      commit,
      undefined,
      this.createLogMenuAPI(repository),
    );
    selectedFile?.run();
  }

  @command('hg.logDefault', { repository: true })
  async logDefault(repository: Repository): Promise<void> {
    await this.presentLog(repository, CommitSources.Branch, {
      branch: 'default',
    });
  }

  @command('hg.logRepo', { repository: true })
  async logRepo(repository: Repository): Promise<void> {
    await this.presentLog(repository, CommitSources.Repo, {});
  }

  @command('hg.fileLog')
  async fileLog(uri?: Uri): Promise<void> {
    if (!uri) {
      if (window.activeTextEditor) {
        uri = window.activeTextEditor.document.uri;
      }

      if (!uri || uri.scheme !== 'file') {
        return;
      }
    }

    const repository = this.model.getRepository(uri);
    if (!repository) {
      return;
    }

    const logEntries = await repository.getLogEntries({ file: uri });
    const choice = await interaction.pickCommit(
      CommitSources.File,
      logEntries,
      typedConfig.useBookmarks,
      (commit) => () => {
        if (uri) {
          this.diff(commit, uri);
        }
      },
    );

    if (choice) {
      choice.run();
    }
  }

  /** Offers to turn bookmarks on if they are off. */
  private async isUsingBookmarks(): Promise<boolean> {
    return (
      typedConfig.useBookmarks || !!(await interaction.warnNotUsingBookmarks())
    );
  }

  @command('hg.setBookmark', { repository: true })
  async setBookmark(repository: Repository): Promise<void> {
    if (!(await this.isUsingBookmarks())) {
      return;
    }

    const bookmarkName = await interaction.inputBookmarkName();

    if (bookmarkName) {
      const bookmarkRefs = await repository.getBookmarks();
      const existingBookmarks = bookmarkRefs.filter(
        (ref) => ref.type === RefType.Bookmark,
      ) as Bookmark[];

      const parents = await repository.getParents();
      const currentBookmark = existingBookmarks.filter(
        (b) =>
          b.name === bookmarkName &&
          parents.some((p) => p.hash.startsWith(b.commit!)),
      )[0];
      if (currentBookmark) {
        if (currentBookmark.active) {
          return;
        }

        return repository.update(bookmarkName);
      }

      const existingBookmarkNames = existingBookmarks.map(
        (b: Bookmark) => b.name,
      );
      const alreadyExists = existingBookmarkNames.includes(bookmarkName);
      if (alreadyExists) {
        const force = await interaction.confirmForceSetBookmark(bookmarkName);
        if (!force) {
          return;
        }
      }
      await repository.setBookmark(bookmarkName, { force: alreadyExists });
    }
  }

  @command('hg.removeBookmark', { repository: true })
  async removeBookmark(repository: Repository): Promise<void> {
    if (!(await this.isUsingBookmarks())) {
      return;
    }

    const bookmarkRefs = await repository.getBookmarks();
    const existingBookmarks = bookmarkRefs.filter(
      (ref) => ref.type === RefType.Bookmark,
    ) as Bookmark[];
    const bookmark = await interaction.pickBookmarkToRemove(existingBookmarks);
    if (bookmark) {
      await repository.removeBookmark(bookmark.name);
    }
  }

  // Toggle line annotations for the current file
  @command('hg.toggleAnnotations', { repository: true })
  async toggleAnnotate(_repository: Repository): Promise<void> {
    const activeEditor = window.activeTextEditor;
    // TODO: allow annotate of a specific hg rev
    if (!activeEditor || activeEditor.document.uri.scheme !== 'file') {
      return;
    }
    try {
      this.fileAnnotationsController.toggle(activeEditor);
    } catch (ex) {
      void window.showErrorMessage(
        `Unable to toggle file ${activeEditor.document.uri} annotations. See output channel for more details`,
      );
    }
  }

  private async diffFile(
    repository: Repository,
    rev1: Revision | undefined, // undefined for the parent of a root commit
    rev2: Revision,
    file: IFileStatus,
  ) {
    const uri = repository.toUri(file.path);
    const left = toHgUri(uri, rev1 ? rev1.hash : 'null');
    const right = toHgUri(uri, rev2.hash);
    const baseName = path.basename(uri.fsPath);
    const title = `${baseName} (#${rev1 ? rev1.revision : -1} vs. ${rev2.revision})`;

    await commands.executeCommand('vscode.diff', left, right, title);
  }

  private async diff(commit: Commit, uri: Uri) {
    const left = toHgUri(uri, commit.hash);
    const right = uri;
    const baseName = path.basename(uri.fsPath);
    const title = `${baseName} (#${commit.revision} vs. local)`;

    await commands.executeCommand('vscode.diff', left, right, title);
  }

  private createCommand(
    key: string,
    method: Function,
    options: CommandOptions,
  ): (...args: any[]) => Promise<any> {
    const run = async (args: any[]) => {
      if (!options.repository) {
        return method.apply(this, args);
      }

      // try to guess the repository based on the first argument
      const { repositories } = this.model;
      const repository =
        this.model.getRepository(args[0]) ||
        (repositories.length === 1
          ? repositories[0]
          : await this.model.pickRepository());
      return repository && method.apply(this, [repository, ...args]);
    };
    const res = async (...args: any[]) => {
      try {
        return await run(args);
      } catch (err) {
        if (await interaction.errorPromptOpenLog(err)) {
          this.outputChannel.show();
        } else {
          this.focusScm();
        }
      }
    };

    // patch this object, so people can call methods directly
    this[key] = res;
    return res;
  }

  private getSCMResource(
    uri = window.activeTextEditor?.document.uri,
  ): Resource | undefined {
    if (uri?.scheme === 'hg') {
      uri = uri.with({ scheme: 'file' });
    }
    if (uri?.scheme !== 'file') {
      return undefined;
    }

    return this.model.getRepository(uri)?.findResourceByUri(uri);
  }

  /** The ones that `isIncluded` accepts, or the active file when there are none. */
  private selectResources(
    resourceStates: SourceControlResourceState[],
    isIncluded: (resource: Resource) => boolean,
  ): Resource[] {
    // can be empty when called from a keybinding
    const candidates = resourceStates.length
      ? resourceStates
      : [this.getSCMResource()];
    return candidates.filter(
      (r): r is Resource => r instanceof Resource && isIncluded(r),
    );
  }

  private async runByRepository(
    resources: Resource[],
    fn: (repository: Repository, uris: Uri[]) => Promise<void>,
  ): Promise<void> {
    const urisByRepository = new Map<Repository, Uri[]>();
    for (const { resourceUri } of resources) {
      const repository = this.model.getRepository(resourceUri);
      if (!repository) {
        console.warn('Could not find hg repository for ', resourceUri);
        continue;
      }
      const uris = urisByRepository.get(repository) || [];
      urisByRepository.set(repository, [...uris, resourceUri]);
    }

    await Promise.all(
      [...urisByRepository].map(([repository, uris]) => fn(repository, uris)),
    );
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
