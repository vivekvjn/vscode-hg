import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CommandCenter } from '../src/commands';
import { CurrentLineAnnotationProvider } from '../src/annotations';
import { Hg, HgFinder } from '../src/hg';
import * as main from '../src/main';
import { Repository } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Reported issues', () => {
  let hg: Hg;
  let tempDirs: string[];
  let disposables: { dispose(): void }[];

  function tempDir(): string {
    const dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    tempDirs.push(dir);
    return dir;
  }

  function initRepo(username = 'Test <test@example.com>'): string {
    const dir = tempDir();
    execFileSync('hg', ['init', dir]);
    fs.appendFileSync(
      path.join(dir, '.hg', 'hgrc'),
      `[ui]\nusername = ${username}\n`,
    );
    return dir;
  }

  async function openRepository(root: string): Promise<Repository> {
    const repository = new Repository(hg.open(root));
    disposables.push(repository);
    await repository.status();
    return repository;
  }

  // The extension has already registered the commands, so call the methods
  const commandCenter: CommandCenter = Object.create(CommandCenter.prototype);

  suiteSetup(async () => {
    const outputChannel = vscode.window.createOutputChannel('Hg tests');
    const info = await main.findHg(undefined, outputChannel);
    outputChannel.dispose();
    hg = new Hg({
      hgPath: info.path,
      version: info.version,
      enableInstrumentation: false,
    });
  });

  setup(() => {
    tempDirs = [];
    disposables = [];
  });

  teardown(async () => {
    disposables.forEach((d) => d.dispose());
    await removeFolders(...tempDirs);
  });

  test('looks for hg where macOS installers put it', async () => {
    const attempts: string[] = [];
    const finder: any = new HgFinder({ log: (p) => attempts.push(p) });
    finder.findSpecificHg = async (p: string) => {
      attempts.push(p);
      throw new Error('Not found');
    };
    await assert.rejects(finder.findHgDarwin());
    assert.deepStrictEqual(attempts, [
      '/Applications/TortoiseHg.app/Contents/MacOS/hg',
      '/opt/homebrew/bin/hg',
      '/usr/local/bin/hg',
      'hg',
    ]);
  });

  test('commits a change that has not been noticed yet', async () => {
    const root = initRepo();
    fs.writeFileSync(path.join(root, 'file'), 'one');
    execFileSync('hg', ['commit', '-q', '-A', '-m', 'one'], { cwd: root });
    const repository = await openRepository(root);
    fs.writeFileSync(path.join(root, 'file'), 'two, longer');

    repository.sourceControl.inputBox.value = 'second';
    await commandCenter.commitWithInput(repository);
    assert.strictEqual(await repository.getLastCommitMessage(), 'second');
  });

  test('counts incoming and outgoing one at a time', async () => {
    const repository = await openRepository(initRepo());
    const calls: string[] = [];
    const count = (name: string) => async () => {
      calls.push(`${name} starts`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      calls.push(`${name} ends`);
      return 1;
    };
    const inner = (repository as any).repository;
    inner.countIncoming = count('incoming');
    inner.countOutgoing = count('outgoing');

    await repository.countIncomingOutgoingAfterDelay(undefined, 0);
    assert.strictEqual(calls.length, 4);
    assert.strictEqual(calls[1], calls[0].replace('starts', 'ends'));
    assert.deepStrictEqual(repository.syncCounts, { incoming: 1, outgoing: 1 });
  });

  suite('current line annotation', () => {
    let provider: CurrentLineAnnotationProvider;
    let editor: any;
    let drawn: number[];
    let annotateCalls: number;
    let whileAnnotating: () => void;

    const moveTo = (line: number) => {
      const position = new vscode.Position(line, 0);
      editor.selections = [new vscode.Selection(position, position)];
      provider.onTextEditorSelectionChanged({
        textEditor: editor,
        selections: editor.selections,
        kind: undefined,
      });
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

    setup(async () => {
      const file = path.join(tempDir(), 'file');
      fs.writeFileSync(file, 'a\nb\nc\nd');
      drawn = [];
      annotateCalls = 0;
      whileAnnotating = () => {};
      editor = {
        document: await vscode.workspace.openTextDocument(file),
        setDecorations: (_type: any, decorations: any[]) =>
          drawn.push(...decorations.map((d) => d.range.start.line)),
      };
      const annotation = { hash: '1', user: 'me', description: 'text' };
      const repository = {
        untrackedGroup: { getResource: () => undefined },
        annotate: async () => {
          annotateCalls++;
          whileAnnotating();
          return [annotation, annotation, annotation, annotation];
        },
      };
      provider = Object.create(CurrentLineAnnotationProvider.prototype);
      (provider as any).model = { getRepository: () => repository };
    });

    test('waits for the cursor to stop', async () => {
      for (const line of [0, 1, 2, 3]) {
        moveTo(line);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await settle();
      assert.strictEqual(annotateCalls, 1);
      assert.deepStrictEqual(drawn, [3]);
    });

    test('drops a result for a line the cursor has left', async () => {
      whileAnnotating = () => {
        whileAnnotating = () => {};
        moveTo(2);
      };
      moveTo(1);
      await settle();
      assert.deepStrictEqual(drawn, [2]);
    });

    test('asks hg again only when the file has been saved', async () => {
      moveTo(0);
      await settle();
      moveTo(1);
      await settle();
      assert.strictEqual(annotateCalls, 1);

      fs.utimesSync(editor.document.uri.fsPath, 1, 1);
      moveTo(2);
      await settle();
      assert.strictEqual(annotateCalls, 2);
      assert.deepStrictEqual(drawn, [0, 1, 2]);
    });

    test('allows for unsaved changes', async () => {
      const { document } = editor;
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(1, 0), 'new\n');
      await vscode.workspace.applyEdit(edit);
      try {
        assert.deepStrictEqual(
          (await provider.diffUnsavedContents(document)).map((c) => [
            c.modifiedStartLineNumber,
            c.modifiedEndLineNumber,
          ]),
          [[2, 2]],
        );
      } finally {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('workbench.action.files.revert');
      }
      assert.deepStrictEqual(await provider.diffUnsavedContents(document), []);
    });
  });
});
