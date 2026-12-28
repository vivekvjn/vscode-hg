import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CommandCenter } from '../commands';
import { HgDecorationProvider } from '../decorationProvider';
import { Model } from '../model';
import { Repository } from '../repository';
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
});
