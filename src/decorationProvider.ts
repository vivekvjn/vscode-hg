import {
  Disposable,
  EventEmitter,
  FileDecoration,
  FileDecorationProvider,
  ThemeColor,
  Uri,
  window,
  workspace,
} from 'vscode';
import * as nls from 'vscode-nls';
import typedConfig from './config';
import { Model } from './model';
import { MergeStatus, Repository, Resource, Status } from './repository';
import { dispose } from './util';

const localize = nls.loadMessageBundle();

function createDecoration(badge: string, tooltip: string, color: string) {
  // Git's extension defines these colors, so themes already have them
  const decoration = new FileDecoration(
    badge,
    tooltip,
    new ThemeColor(`gitDecoration.${color}ResourceForeground`),
  );
  decoration.propagate = true; // to the folders it is in
  return decoration;
}

const CONFLICT = createDecoration(
  '!',
  localize('conflict', 'Conflict'),
  'conflicting',
);
const DECORATIONS = new Map<Status, FileDecoration>([
  [
    Status.MODIFIED,
    createDecoration('M', localize('modified', 'Modified'), 'modified'),
  ],
  [Status.ADDED, createDecoration('A', localize('added', 'Added'), 'added')],
  [
    Status.RENAMED,
    createDecoration('R', localize('renamed', 'Renamed'), 'renamed'),
  ],
  [
    Status.DELETED,
    createDecoration('D', localize('removed', 'Removed'), 'deleted'),
  ],
  [
    Status.MISSING,
    createDecoration('D', localize('missing', 'Missing'), 'deleted'),
  ],
  [
    Status.UNTRACKED,
    createDecoration('?', localize('untracked', 'Untracked'), 'untracked'),
  ],
]);

function decorationOf(resource: Resource): FileDecoration | undefined {
  return resource.mergeStatus === MergeStatus.UNRESOLVED
    ? CONFLICT
    : DECORATIONS.get(resource.status);
}

type Decorations = Map<string, FileDecoration>; // by uri

/** Shows the status of files in the explorer and on editor tabs. */
export class HgDecorationProvider implements FileDecorationProvider {
  private _onDidChangeFileDecorations = new EventEmitter<Uri[]>();
  readonly onDidChangeFileDecorations = this._onDidChangeFileDecorations.event;

  private decorations = new Map<Repository, Decorations>();
  private listeners = new Map<Repository, Disposable>();
  private disposables: Disposable[] = [];

  constructor(private model: Model) {
    model.onDidOpenRepository(this.add, this, this.disposables);
    model.onDidCloseRepository(this.remove, this, this.disposables);
    workspace.onDidChangeConfiguration(
      (e) => {
        if (e.affectsConfiguration('hg.decorations.enabled')) {
          model.repositories.forEach((r) => this.update(r));
        }
      },
      null,
      this.disposables,
    );
    model.repositories.forEach((r) => this.add(r));
    this.disposables.push(window.registerFileDecorationProvider(this));
  }

  provideFileDecoration(uri: Uri): FileDecoration | undefined {
    if (uri.scheme !== 'file') {
      return undefined;
    }
    const repository = this.model.getRepository(uri);
    return repository && this.decorations.get(repository)?.get(uri.toString());
  }

  private add(repository: Repository): void {
    this.listeners.set(
      repository,
      repository.onDidChangeStatus(() => this.update(repository)),
    );
    this.update(repository);
  }

  private remove(repository: Repository): void {
    this.listeners.get(repository)?.dispose();
    this.listeners.delete(repository);
    this.replace(repository, new Map());
    this.decorations.delete(repository);
  }

  private update(repository: Repository): void {
    const decorations: Decorations = new Map();
    if (typedConfig.decorationsEnabled) {
      const groups = [
        repository.untrackedGroup,
        repository.workingDirectoryGroup,
        repository.stagingGroup,
        repository.mergeGroup,
        repository.conflictGroup,
      ];
      for (const resource of groups.flatMap((group) => group.resources)) {
        const decoration = decorationOf(resource);
        if (decoration) {
          decorations.set(resource.resourceUri.toString(), decoration);
        }
      }
    }
    this.replace(repository, decorations);
  }

  private replace(repository: Repository, current: Decorations): void {
    const previous: Decorations = this.decorations.get(repository) || new Map();
    this.decorations.set(repository, current);

    const changed = [...new Set([...previous.keys(), ...current.keys()])]
      .filter((uri) => previous.get(uri) !== current.get(uri))
      .map((uri) => Uri.parse(uri));
    if (changed.length) {
      this._onDidChangeFileDecorations.fire(changed);
    }
  }

  dispose(): void {
    this.listeners.forEach((listener) => listener.dispose());
    this.listeners.clear();
    this.disposables = dispose(this.disposables);
  }
}
