import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { AutoIncomingOutgoing } from '../src/autoinout';
import { Model } from '../src/model';
import { Repository } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Source control', () => {
  let model: Model;
  let root: string;
  let repository: Repository;

  const uri = (name: string) => vscode.Uri.file(path.join(root, name));
  const run = (...args: string[]) =>
    execFileSync('hg', args, { cwd: root, encoding: 'utf8' });
  const write = (name: string, contents = '') => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), contents);
  };
  const untracked = () =>
    repository.untrackedGroup.resources
      .map((r) => path.relative(root, r.resourceUri.fsPath))
      .map((name) => name.split(path.sep).join('/'))
      .sort();

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension('vivekvijayan.hg');
    model = await extension!.activate();
  });

  setup(async () => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    run('init');
    write('file', 'first\n');
    run('commit', '-q', '-A', '-m', 'first', '-u', 'test');
    await model.tryOpenRepository(root);
    repository = model.getRepository(uri('.'))!;
    await repository.status();
  });

  teardown(async () => {
    await repository.status(); // let hg finish
    model.close(repository);
    await removeFolders(root);
  });

  // As here, the .hg folder isn't in the workspace when that is a subfolder
  test('notices commits made outside VS Code', async () => {
    write('file', 'second\n');
    await repository.status();
    assert.strictEqual(repository.isClean, false);
    await new Promise((resolve) => setTimeout(resolve, 500)); // start watching

    run('commit', '-q', '-m', 'second', '-u', 'test');
    const deadline = Date.now() + 12000;
    while (!repository.isClean && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.strictEqual(repository.isClean, true);
  });

  test('says how to commit, and where to', async () => {
    const placeholder = () => repository.sourceControl.inputBox.placeholder;
    assert.strictEqual(placeholder(), "Message ({0} to commit on 'default')");
    run('branch', '-q', 'other');
    await repository.status();
    assert.strictEqual(placeholder(), "Message ({0} to commit on 'other')");
  });

  suite('ignoring files', () => {
    test('ignores exactly the chosen files', async () => {
      const chosen = [
        'a#b',
        'br[1]{2},c',
        '[#] $(1)+^.x',
        'dir/a b',
        'é',
        'plain',
      ];
      const others = ['ab', 'br1', 'dir/a', 'dir/plain', 'plain.bak'];
      if (process.platform !== 'win32') {
        // Windows doesn't allow these names
        chosen.push('back\\slash', 'q?z', 'star*x', 'trailing ');
        others.push('qyz', 'staryx');
      }
      [...chosen, ...others].forEach((name) => write(name));
      write('.hgignore', '^nothing$'); // no line break at the end
      await repository.status();

      await repository.ignore(...chosen.map(uri));
      assert.deepStrictEqual(untracked(), ['.hgignore', ...others].sort());
      const [first] = fs
        .readFileSync(path.join(root, '.hgignore'), 'utf8')
        .split('\n');
      assert.strictEqual(first, '^nothing$');
    });

    test('creates the file, and keeps its line endings', async () => {
      const read = () => fs.readFileSync(path.join(root, '.hgignore'), 'utf8');
      ['one', 'two'].forEach((name) => write(name));
      await repository.status();
      await repository.ignore(uri('one'));
      assert.strictEqual(read(), 'rootglob:one\n');

      write('.hgignore', 'rootglob:one\r\n');
      await repository.ignore(uri('two'));
      assert.strictEqual(read(), 'rootglob:one\r\nrootglob:two\r\n');
      assert.deepStrictEqual(untracked(), ['.hgignore']);
    });
  });

  suite('counting incoming and outgoing changes', () => {
    const window = vscode.window as any;
    const state = Object.getOwnPropertyDescriptor(window, 'state')!;
    const setFocused = (focused: boolean) =>
      Object.defineProperty(window, 'state', {
        configurable: true,
        get: () => ({ focused, active: focused }),
      });
    const noEvent = () => ({ dispose: () => {} });
    let counts: number;
    let auto: any;

    setup(() => {
      counts = 0;
      auto = new AutoIncomingOutgoing({
        onDidChangeHgrc: noEvent,
        onDidRunOperation: noEvent,
        changeAutoInoutState: () => {},
        countIncomingOutgoingAfterDelay: async () => counts++,
      } as any);
    });

    teardown(async () => {
      auto.dispose();
      Object.defineProperty(window, 'state', state);
      await vscode.workspace
        .getConfiguration('hg')
        .update('autoInOutInterval', undefined, true);
    });

    test('waits until someone is looking at the window', async () => {
      setFocused(false);
      await auto.refresh();
      await auto.refresh();
      assert.strictEqual(counts, 0);

      setFocused(true);
      auto.onFocus();
      assert.strictEqual(counts, 1);
      auto.onFocus();
      assert.strictEqual(counts, 1, 'only when one was due');
    });

    test('uses a new interval straight away', async () => {
      const { timer } = auto;
      const config = vscode.workspace.getConfiguration('hg');
      await config.update('autoInOutInterval', 60, true);
      auto.onConfiguration();
      assert.notStrictEqual(auto.timer, timer);
      assert.strictEqual(auto.timer._repeat ?? 60000, 60000);

      const changed = auto.timer;
      auto.onConfiguration();
      assert.strictEqual(auto.timer, changed, 'the same interval');
    });
  });
});
