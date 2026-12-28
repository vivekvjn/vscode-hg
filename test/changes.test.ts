import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CommandCenter } from '../src/commands';
import { HgDecorationProvider } from '../src/decorationProvider';
import { revertSelectedLines } from '../src/diff';
import { Model } from '../src/model';
import { Repository } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Viewing and reverting changes', () => {
  let model: Model;
  let root: string;
  let repository: Repository;
  const commandCenter: CommandCenter = Object.create(CommandCenter.prototype);

  const uri = (name: string) => vscode.Uri.file(path.join(root, name));
  const run = (...args: string[]) =>
    execFileSync('hg', args, { cwd: root, encoding: 'utf8' });
  const write = (name: string, contents: string) =>
    fs.writeFileSync(path.join(root, name), contents);
  const read = (name: string) => fs.readFileSync(path.join(root, name), 'utf8');

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension('vivekvijayan.hg');
    model = await extension!.activate();
    (commandCenter as any).model = model;
  });

  setup(async () => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    run('init');
    fs.appendFileSync(
      path.join(root, '.hg', 'hgrc'),
      '[ui]\nusername = Test <test@example.com>\n',
    );
    ['modified', 'removed', 'missing', 'old'].forEach((name) =>
      write(name, `${name}\n1\n2\n3\n`),
    );
    run('commit', '-q', '-A', '-m', 'first');
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await repository.status(); // let hg finish
    model.close(repository);
    await removeFolders(root);
  });

  async function open() {
    await model.tryOpenRepository(root);
    repository = model.getRepository(uri('.'))!;
    await repository.status();
  }

  function makeChanges() {
    write('modified', 'modified\n1\nchanged\n3\n');
    write('added', 'added\n');
    write('untracked', 'untracked\n');
    run('add', '-q', 'added');
    run('remove', '-q', 'removed');
    fs.rmSync(path.join(root, 'missing'));
    run('rename', '-q', 'old', 'new');
  }

  /** Records what is passed to VS Code's multiple file diff editor. */
  async function recordChanges(action: () => Promise<any>) {
    const commands = vscode.commands as any;
    const original = commands.executeCommand;
    let recorded: any[] = [];
    commands.executeCommand = async (id: string, ...args: any[]) => {
      if (id === 'vscode.changes') {
        recorded = args;
      }
      return original.call(commands, id, ...args);
    };
    try {
      await action();
    } finally {
      commands.executeCommand = original;
    }

    const contents = async (side?: vscode.Uri) =>
      side && Buffer.from(await vscode.workspace.fs.readFile(side)).toString();
    const files: { [name: string]: (string | undefined)[] } = {};
    for (const [label, left, right] of recorded[1] || []) {
      files[path.basename(label.fsPath)] = [
        await contents(left),
        await contents(right),
      ];
    }
    return { title: recorded[0], files };
  }

  test('shows the status of files', async () => {
    makeChanges();
    await open();
    const provider = new HgDecorationProvider(model);
    try {
      const badge = (name: string) =>
        provider.provideFileDecoration(uri(name))?.badge;
      assert.deepStrictEqual(
        ['modified', 'added', 'removed', 'missing', 'new', 'untracked'].map(
          badge,
        ),
        ['M', 'A', 'D', 'D', 'R', '?'],
      );
      assert.strictEqual(badge('clean'), undefined);

      const changed: string[] = [];
      provider.onDidChangeFileDecorations((uris) =>
        changed.push(...uris.map((u) => path.basename(u.fsPath))),
      );
      await repository.status();
      assert.deepStrictEqual(changed, [], 'nothing had changed');
      run('revert', '-q', '-C', 'modified');
      await repository.status();
      assert.deepStrictEqual(changed, ['modified']);
      assert.strictEqual(badge('modified'), undefined);
    } finally {
      provider.dispose();
    }
  });

  test('hides the status of files when that is turned off', async () => {
    makeChanges();
    await open();
    const config = () => vscode.workspace.getConfiguration('hg');
    const provider = new HgDecorationProvider(model);
    const global = vscode.ConfigurationTarget.Global;
    try {
      await config().update('decorations.enabled', false, global);
      await repository.status();
      const decoration = provider.provideFileDecoration(uri('modified'));
      assert.strictEqual(decoration, undefined);
    } finally {
      await config().update('decorations.enabled', undefined, global);
      provider.dispose();
    }
  });

  const MODIFIED = ['modified\n1\n2\n3\n', 'modified\n1\nchanged\n3\n'];

  test('opens all changes together', async () => {
    makeChanges();
    await open();
    const all = await recordChanges(() =>
      commandCenter.viewAllChanges(repository),
    );
    assert.deepStrictEqual(all.files.modified, MODIFIED);
    assert.deepStrictEqual(all.files.added, [undefined, 'added\n']);
    assert.deepStrictEqual(all.files.removed, [
      'removed\n1\n2\n3\n',
      undefined,
    ]);
    assert.deepStrictEqual(all.files.missing, [
      'missing\n1\n2\n3\n',
      undefined,
    ]);
    assert.deepStrictEqual(all.files.new, ['old\n1\n2\n3\n', 'old\n1\n2\n3\n']);
    assert.strictEqual(all.files.untracked, undefined);

    await repository.stage(uri('modified'));
    const staged = await recordChanges(() =>
      commandCenter.viewGroupChanges(repository.stagingGroup.resourceGroup),
    );
    assert.deepStrictEqual(staged.files, { modified: MODIFIED });
  });

  test('keeps the original of a renamed file when it is staged', async () => {
    run('rename', '-q', 'old', 'new');
    write('new', 'old\n1\nchanged\n3\n');
    await open();
    await repository.stage(uri('new'));
    const contents = ['old\n1\n2\n3\n', 'old\n1\nchanged\n3\n'];

    const staged = await recordChanges(() =>
      commandCenter.viewAllChanges(repository),
    );
    assert.deepStrictEqual(staged.files.new, contents);

    await repository.unstage(uri('new'));
    const unstaged = await recordChanges(() =>
      commandCenter.viewAllChanges(repository),
    );
    assert.deepStrictEqual(unstaged.files.new, contents);
  });

  test('opens a whole commit', async () => {
    makeChanges();
    run('commit', '-q', '-A', '-m', 'second\n\nmore');
    await open();
    const view = async (rev: string) => {
      const commit = await repository.getCommitDetails(rev);
      const { viewCommit } = commandCenter.createLogMenuAPI(repository);
      return recordChanges(() => viewCommit(commit));
    };

    const second = await view('1');
    assert.match(second.title, /^[0-9a-f]{12} - second$/);
    assert.deepStrictEqual(second.files.modified, MODIFIED);
    assert.deepStrictEqual(second.files.added, [undefined, 'added\n']);
    assert.deepStrictEqual(second.files.missing[1], undefined);
    assert.deepStrictEqual(second.files.new[0], 'old\n1\n2\n3\n');

    const first = await view('0');
    assert.deepStrictEqual(first.files.old, [undefined, 'old\n1\n2\n3\n']);
  });

  test('reverts the selected lines, keeping line endings', async () => {
    write('crlf', 'a\r\nb\r\nc\r\nd\r\n');
    run('commit', '-q', '-A', '-m', 'crlf');
    write('crlf', 'A\r\nb\r\nC\r\nD\r\n');
    await open();

    const editor = await vscode.window.showTextDocument(uri('crlf'));
    // whole lines, which ends at the start of the line after them
    editor.selection = new vscode.Selection(2, 0, 3, 0);
    await commandCenter.revertSelectedRanges();
    assert.strictEqual(read('crlf'), 'A\r\nb\r\nc\r\nD\r\n');
  });

  test('does not revert lines of a new file', async () => {
    write('added', 'one\ntwo\n');
    run('add', '-q', 'added');
    await open();
    const window = vscode.window as any;
    const original = window.showInformationMessage;
    const messages: string[] = [];
    window.showInformationMessage = async (m: string) => messages.push(m);
    try {
      const editor = await vscode.window.showTextDocument(uri('added'));
      editor.selection = new vscode.Selection(0, 0, 1, 3);
      await commandCenter.revertSelectedRanges();
    } finally {
      window.showInformationMessage = original;
    }
    assert.strictEqual(read('added'), 'one\ntwo\n');
    assert.strictEqual(messages.length, 1);
  });
});

suite('Reverting selected lines', () => {
  const lines = (text: string) => text.split(' ');
  const revert = (original: string, modified: string, ...at: number[]) =>
    revertSelectedLines(lines(original), lines(modified), (line) =>
      at.includes(line),
    ).join(' ');

  test('handles each kind of change', () => {
    // changed, with one line for each original one
    assert.strictEqual(revert('a b c d', 'a B C d', 3), 'a B c d');
    assert.strictEqual(revert('a b c d', 'a B C d', 1, 4), 'a B C d');
    // inserted, also at either end
    assert.strictEqual(revert('a b', 'a x y z b', 3), 'a x z b');
    assert.strictEqual(revert('a', 'a x y', 2), 'a y');
    assert.strictEqual(revert('a', 'x y a', 1), 'y a');
    // deleted, also at either end
    assert.strictEqual(revert('a b c d', 'a d', 1, 2), 'a b c d');
    assert.strictEqual(revert('a b c d', 'a d', 1), 'a d');
    assert.strictEqual(revert('a b c', 'b c', 1), 'a b c');
    assert.strictEqual(revert('a b c', 'a b', 2), 'a b c');
    // changed to another number of lines, so all of it is
    assert.strictEqual(revert('a b c', 'a X Y Z c', 3), 'a b c');
    assert.strictEqual(revert('a b c', 'a X Y Z c', 5), 'a X Y Z c');
    // several changes
    assert.strictEqual(revert('a b c d e', 'A b C d E', 1, 5), 'a b C d e');
  });
});
