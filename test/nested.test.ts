import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Model } from '../src/model';
import { removeFolders } from './removeFolders';

suite('Nested repositories', () => {
  let model: Model;
  let parent: string;

  function initRepo(...segments: string[]): string {
    const dir = path.join(parent, ...segments);
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('hg', ['init', dir]);
    return dir;
  }

  const uri = (...segments: string[]) =>
    vscode.Uri.file(path.join(parent, ...segments));
  const rootOf = (...segments: string[]) =>
    model.getRepository(uri(...segments))?.root;
  const openRoots = () =>
    model.repositories
      .map((r) => r.root)
      .filter((root) => root.startsWith(parent))
      .sort();

  async function waitForRoots(...roots: string[]) {
    const deadline = Date.now() + 10000;
    while (openRoots().length < roots.length && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.deepStrictEqual(openRoots(), roots.sort());
  }

  const setDetectSubrepos = (value: boolean | undefined) =>
    vscode.workspace
      .getConfiguration('hg')
      .update('detectSubrepos', value, vscode.ConfigurationTarget.Global);

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension('vivekvijayan.hg');
    model = await extension!.activate();
    await model.isInitialized;
  });

  setup(() => {
    parent = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    initRepo();
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await Promise.all(
      model.repositories
        .filter((r) => r.root.startsWith(parent))
        .map(async (r) => {
          await r.status(); // let hg finish, for Windows to delete the folder
          model.close(r);
        }),
    );
    await removeFolders(parent);
  });

  for (const order of ['parent first', 'nested first']) {
    test(`uses the closest repository, opened ${order}`, async () => {
      const nested = initRepo('a', 'nested');
      const roots = [parent, nested];
      for (const root of order === 'parent first' ? roots : roots.reverse()) {
        await model.tryOpenRepository(root);
      }
      await waitForRoots(parent, nested);

      assert.strictEqual(rootOf('file'), parent);
      assert.strictEqual(rootOf('a', 'file'), parent);
      assert.strictEqual(rootOf('a', 'nested', 'b', 'file'), nested);
      assert.strictEqual(rootOf('a', 'nested-not', 'file'), parent);
    });
  }

  test('opens a nested repository when one of its files is', async () => {
    const nested = initRepo('a', 'nested');
    fs.writeFileSync(path.join(nested, 'file'), 'one');
    await model.tryOpenRepository(parent);
    await waitForRoots(parent);

    await vscode.window.showTextDocument(uri('a', 'nested', 'file'));
    await waitForRoots(parent, nested);
  });

  test('does not open the same repository twice', async () => {
    fs.mkdirSync(path.join(parent, 'a', 'b'), { recursive: true });
    await model.tryOpenRepository(parent);
    await model.tryOpenRepository(path.join(parent, 'a', 'b'));
    await model.tryOpenRepository(parent);
    await waitForRoots(parent);
  });

  suite('listed in .hgsub', () => {
    let sub: string;
    let deep: string;

    setup(() => {
      sub = initRepo('sub');
      deep = initRepo('sub', 'x y', 'deep');
      initRepo('unlisted');
      fs.writeFileSync(
        path.join(parent, '.hgsub'),
        '# a = b\r\nsub = https://example.com/sub\r\nmissing = ../m\r\n' +
          '[subpaths]\r\nunlisted = c\r\n',
      );
      fs.writeFileSync(path.join(sub, '.hgsub'), 'x y/deep=../deep\n');
    });

    test('are opened with their parent', async () => {
      await model.tryOpenRepository(parent);
      await waitForRoots(parent, sub, deep);
    });

    test('are not opened when that is turned off', async () => {
      await setDetectSubrepos(false);
      try {
        await model.tryOpenRepository(parent);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await waitForRoots(parent);
      } finally {
        await setDetectSubrepos(undefined);
      }
    });
  });
});
