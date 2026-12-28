import { DiffComputer, IDiffComputerOpts, ILineChange } from 'vscode-diff';

import * as fs from 'fs';
import { debounce } from './decorators';

import { applyLineChangesToAnnotations } from './diff';

import {
  DecorationOptions,
  Disposable,
  Range,
  TextEditorDecorationType,
  window,
  DecorationRangeBehavior,
  DecorationRenderOptions,
  TextEditorSelectionChangeEvent,
  TextDocument,
  ThemeColor,
  workspace,
  ConfigurationChangeEvent,
  Uri,
  TextEditor,
  MarkdownString,
  TextDocumentChangeEvent,
} from 'vscode';
import { Hg, ILineAnnotation, UNCOMMITTED_HASH } from './hg';
import { Model, ModelChangeEvent } from './model';
import { Repository } from './repository';
import typedConfig from './config';
import * as nls from 'vscode-nls';

const localize = nls.loadMessageBundle();

const GUTTER_CHARACTER_WIDTH = 50;

const shortHash = (hash: string) => hash.slice(0, 12);

const currentLineDecoration: TextEditorDecorationType =
  window.createTextEditorDecorationType({
    after: {
      margin: '0 0 0 3em',
      textDecoration: 'none',
    },
    rangeBehavior: DecorationRangeBehavior.ClosedOpen,
  } as DecorationRenderOptions);

const gutterDecoration: TextEditorDecorationType =
  window.createTextEditorDecorationType({
    before: {
      margin: '0',
      textDecoration: 'none',
    },
    rangeBehavior: DecorationRangeBehavior.ClosedOpen,
  } as DecorationRenderOptions);
const fileCache = new (class LineAnnotationCache {
  private fileAnnotationCache = new Map<
    Uri,
    { savedAt: number; annotations: Promise<ILineAnnotation[]> }
  >();

  async getFileAnnotations(
    repo: Repository,
    uri: Uri,
  ): Promise<ILineAnnotation[]> {
    // These are for the file on disk, so are out of date once that changes
    const { mtimeMs: savedAt } = await fs.promises.stat(uri.fsPath);
    const cached = this.fileAnnotationCache.get(uri);
    if (cached && cached.savedAt === savedAt) {
      return cached.annotations;
    }

    const entry = { savedAt, annotations: repo.annotate(uri, 'wdir()') };
    this.fileAnnotationCache.set(uri, entry);
    try {
      return await entry.annotations;
    } catch (e) {
      if (this.fileAnnotationCache.get(uri) === entry) {
        this.fileAnnotationCache.delete(uri);
      }
      throw e;
    }
  }

  clearFileCache(file?: Uri | TextDocument): void {
    // Clear cache of a single file if given, or the whole thing
    if (file instanceof Uri) {
      this.fileAnnotationCache.delete(file);
    } else if (file) {
      this.fileAnnotationCache.delete((file as TextDocument).uri);
    } else {
      this.fileAnnotationCache.clear();
    }
  }
})();

abstract class BaseAnnotationProvider extends Disposable {
  protected disposable: Disposable | undefined;
  protected configDisposable: Disposable;
  protected hg: Hg;
  protected model: Model;

  constructor(hg: Hg, model: Model) {
    super(() => this.dispose());
    this.hg = hg;
    this.model = model;
    this.configDisposable = Disposable.from(
      workspace.onDidChangeConfiguration(this.onConfigurationChanged, this),
    );
    this.applyConfiguration();
  }

  onConfigurationChanged(e: ConfigurationChangeEvent): void {
    if (e.affectsConfiguration('hg')) {
      this.applyConfiguration();
    }
  }

  abstract applyConfiguration(): void;

  /** The changes in the editor that haven't been saved. */
  async diffUnsavedContents(document: TextDocument): Promise<ILineChange[]> {
    if (!document.isDirty) {
      return [];
    }

    const editorLines = document.getText().split('\n');
    const saved = await fs.promises.readFile(document.uri.fsPath, 'utf8');
    const savedLines = saved.split('\n');
    const options: IDiffComputerOpts = {
      shouldPostProcessCharChanges: false,
      shouldIgnoreTrimWhitespace: true,
      shouldMakePrettyDiff: false,
      shouldComputeCharChanges: false,
      maxComputationTime: 0, // time in milliseconds, 0 => no computation limit.
    };
    const diffComputer = new DiffComputer(savedLines, editorLines, options);
    const lineChanges: ILineChange[] = diffComputer.computeDiff().changes;
    return lineChanges;
  }

  dispose(): void {
    this.stop();
    this.configDisposable.dispose();
  }

  stop(): void {
    this.disposable?.dispose();
    this.disposable = undefined;
    fileCache.clearFileCache();
  }
}

export class CurrentLineAnnotationProvider extends BaseAnnotationProvider {
  applyConfiguration(): void {
    if (typedConfig.lineAnnotationEnabled) {
      this.start();
    } else {
      this.stop();
    }
  }

  @debounce(100)
  async onTextEditorSelectionChanged(
    event: TextEditorSelectionChangeEvent,
  ): Promise<void> {
    const { textEditor } = event;
    const { version } = textEditor.document;
    const activeLines = () => textEditor.selections.map((x) => x.active.line);
    const selections = activeLines();
    if (event.textEditor.document.uri.scheme !== 'file') {
      return;
    }
    const repo = this.model.getRepository(event.textEditor.document.uri);
    if (!repo) {
      return;
    }
    const uncommittedChangeDiffs = await this.diffUnsavedContents(
      event.textEditor.document,
    );
    const workingCopyAnnotations = await fileCache.getFileAnnotations(
      repo,
      event.textEditor.document.uri,
    );
    const annotations = applyLineChangesToAnnotations(
      workingCopyAnnotations,
      uncommittedChangeDiffs,
    );

    // The cursor or text changed while hg ran, so this would be misplaced
    if (
      textEditor.document.version !== version ||
      activeLines().join() !== selections.join()
    ) {
      return;
    }

    const decorations = this.generateDecorations(
      annotations,
      selections,
      event.textEditor.document,
    );

    event.textEditor.setDecorations(currentLineDecoration, decorations);
  }

  generateDecorations(
    annotations: ILineAnnotation[],
    selections: number[],
    document: TextDocument,
  ): DecorationOptions[] {
    const annotationColor = new ThemeColor(
      'editorOverviewRuler.modifiedForeground',
    );
    const decorations = annotations.map((annotation, l) => {
      let text = '';
      if (selections.includes(l)) {
        text = this.formatAnnotation(annotation);
      }
      return {
        range: document.validateRange(
          new Range(l, Number.MAX_SAFE_INTEGER, l, Number.MAX_SAFE_INTEGER),
        ),
        renderOptions: {
          after: {
            color: annotationColor,
            contentText: text,
            fontWeight: 'normal',
          },
        },
      };
    });
    return decorations;
  }

  formatAnnotation(annotation: ILineAnnotation): string {
    if (annotation.hash === UNCOMMITTED_HASH) {
      return 'Uncommitted changes';
    } else {
      return `${annotation.user}, ${annotation.date?.toLocaleDateString()} • ${
        annotation.description
      }`;
    }
  }

  @debounce(1000)
  onRepositoryChanged(_e: ModelChangeEvent): void {
    fileCache.clearFileCache();
  }

  start(): void {
    this.disposable = Disposable.from(
      window.onDidChangeTextEditorSelection(
        this.onTextEditorSelectionChanged,
        this,
      ),
      workspace.onDidCloseTextDocument(fileCache.clearFileCache, fileCache),
      this.model.onDidChangeRepository(this.onRepositoryChanged, this),
    );
  }
}

export class GutterAnnotationProvider extends BaseAnnotationProvider {
  private _editor: TextEditor;
  private _decorations: DecorationOptions[] | undefined;

  constructor(editor: TextEditor, hg: Hg, model: Model) {
    super(hg, model);
    this._editor = editor;
  }

  applyConfiguration(): void {
    return;
  }

  async provideAnnotations(): Promise<void> {
    const repo = this.model.getRepository(this._editor.document.uri);
    if (!repo) {
      return;
    }
    const uncommittedChangeDiffs = await this.diffUnsavedContents(
      this._editor.document,
    );
    const workingCopyAnnotations = await fileCache.getFileAnnotations(
      repo,
      this._editor.document.uri,
    );
    const annotations = applyLineChangesToAnnotations(
      workingCopyAnnotations,
      uncommittedChangeDiffs,
    );

    const decorations = this.generateDecorations(
      annotations,
      [],
      this._editor.document,
    );

    this.setDecorations(decorations);
  }

  protected setDecorations(decorations: DecorationOptions[]): void {
    if (this._decorations?.length) {
      this.clearDecorations();
    }

    this._decorations = decorations;
    if (this._decorations?.length) {
      this._editor.setDecorations(gutterDecoration, decorations);
    }
  }

  clearDecorations(): void {
    if (!this._editor) {
      return;
    }

    this._editor.setDecorations(gutterDecoration, []);
    this._decorations = undefined;
  }

  generateDecorations(
    annotations: ILineAnnotation[],
    selections: number[],
    document: TextDocument,
  ): DecorationOptions[] {
    const annotationColor = new ThemeColor('input.foreground');
    let previousHash: string | undefined;
    const decorations = annotations.map((annotation, l) => {
      let text: string;
      if (annotation.hash !== previousHash) {
        text = this.formatAnnotation(annotation);
        previousHash = annotation.hash;
      } else {
        text = ''.padEnd(GUTTER_CHARACTER_WIDTH);
      }
      const decoration = {
        range: document.validateRange(new Range(l, 0, l, 0)),
        hoverMessage: this.hoverForAnnotation(annotation, document.uri),
        renderOptions: {
          before: {
            backgroundColor: new ThemeColor('editorGroupHeader.tabsBackground'),
            color: annotationColor,
            contentText: text,
            fontWeight: 'normal',
            height: '100%',
            margin: '0 26px -1px 6px',
            textDecoration: 'overline solid rgba(0, 0, 0, .2)',
            width: `calc(${GUTTER_CHARACTER_WIDTH}ch)`,
          },
        },
      };
      return decoration;
    });
    return decorations;
  }

  hoverForAnnotation(
    annotation: ILineAnnotation,
    _fileUri: Uri,
  ): MarkdownString {
    if (annotation.hash === UNCOMMITTED_HASH) {
      return new MarkdownString('Uncommitted changes');
    }

    const args = encodeURIComponent(JSON.stringify([annotation.hash]));
    const copyTitle = localize('copy hash', 'Copy full hash');
    let hoverMsg = new MarkdownString(
      `[${shortHash(annotation.hash)}](command:hg.logRev?${args}) ` +
        `[$(copy)](command:hg.copyHash?${args} "${copyTitle}"): `,
      true, // for the icon
    );
    hoverMsg = hoverMsg.appendText(
      `${annotation.user} &bullet; ${annotation.description}`,
    );
    hoverMsg.isTrusted = true;
    return hoverMsg;
  }

  formatAnnotation(annotation: ILineAnnotation): string {
    if (annotation.hash === UNCOMMITTED_HASH) {
      return 'Uncommitted changes'.padEnd(GUTTER_CHARACTER_WIDTH);
    } else if (!annotation.description) {
      return shortHash(annotation.hash).padEnd(GUTTER_CHARACTER_WIDTH);
    } else {
      const dateString = annotation.date?.toLocaleDateString() || '';
      const descriptionWidth = GUTTER_CHARACTER_WIDTH - dateString.length - 2;
      let description;
      if (annotation.description.length >= descriptionWidth) {
        description =
          annotation.description.substring(0, descriptionWidth - 1) + '…';
      } else {
        description = annotation.description.padEnd(descriptionWidth, '\u00a0');
      }
      return `${description}  ${dateString}`;
    }
  }

  restore(editor: TextEditor): void {
    this._editor = editor;
    if (this._decorations?.length) {
      this._editor.setDecorations(gutterDecoration, this._decorations);
    }
  }

  start(): void {
    this.provideAnnotations();
  }

  stop(): void {
    this.clearDecorations();
    fileCache.clearFileCache(this._editor.document);
  }

  dispose(): void {
    this.stop();
  }
}

export class FileAnnotationController implements Disposable {
  private _hg: Hg;
  private _model: Model;
  private _disposables = new Array<Disposable>();
  private _annotationProviders = new Map<Uri, GutterAnnotationProvider>();

  constructor(hg: Hg, model: Model) {
    this._hg = hg;
    this._model = model;
    this._disposables.push(
      workspace.onDidChangeTextDocument(this.onDocumentChanged, this),
      workspace.onDidCloseTextDocument(this.onDocumentClosed, this),
      window.onDidChangeVisibleTextEditors(
        this.onVisibleTextEditorsChanged,
        this,
      ),
    );
  }

  isShowing(editor: TextEditor): boolean {
    return this._annotationProviders.has(this.getProviderKey(editor));
  }

  toggle(editor: TextEditor): void {
    if (this.isShowing(editor)) {
      this.clear(editor.document);
    } else {
      this.show(editor);
    }
  }

  getProvider(
    editor: TextEditor | undefined,
  ): GutterAnnotationProvider | undefined {
    if (!editor || !editor.document) {
      return undefined;
    }
    const key = this.getProviderKey(editor);
    return this._annotationProviders.get(key);
  }

  getProviderKey(docOrEd: TextDocument | TextEditor): Uri {
    let document: TextDocument;
    if ('document' in docOrEd) {
      document = docOrEd.document;
    } else {
      document = docOrEd;
    }
    return document.uri;
  }

  show(editor: TextEditor): void {
    if (this.getProvider(editor)) {
      return;
    }

    const provider = new GutterAnnotationProvider(
      editor,
      this._hg,
      this._model,
    );
    provider.start();
    this._annotationProviders.set(this.getProviderKey(editor), provider);
  }

  clear(document: TextDocument): void {
    const key = this.getProviderKey(document);
    if (!this._annotationProviders.has(key)) {
      return;
    }
    const provider = this._annotationProviders.get(key)!;
    provider.dispose();
    this._annotationProviders.delete(key);
  }

  @debounce(50)
  onDocumentChanged(e: TextDocumentChangeEvent): void {
    // Clear the annotation on edit
    this.clear(e.document);
  }

  onDocumentClosed(document: TextDocument): void {
    this.clear(document);
  }

  onVisibleTextEditorsChanged(editors: readonly TextEditor[]): void {
    // VS Code clears decorations on tab change, so we need to restore them
    let provider: GutterAnnotationProvider | undefined;
    for (const e of editors) {
      provider = this.getProvider(e);
      if (!provider) {
        continue;
      }

      void provider.restore(e);
    }
  }

  dispose(): void {
    this._disposables.forEach((provider) => provider.dispose());
    this._annotationProviders.forEach((provider) => provider.dispose());
  }
}
