import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CommandCenter } from '../src/commands';
import { Hg } from '../src/hg';
import * as main from '../src/main';
import { Repository } from '../src/repository';
import { isSameOrInside } from '../src/util';
import { removeFolders } from './removeFolders';

suite('Smaller fixes', () => {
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
    tempDirs.forEach((d) => hg.close(d));
    await removeFolders(...tempDirs);
  });

  test('reads a large non-ASCII file intact', async () => {
    const root = initRepo();
    const contents = 'x' + 'é'.repeat(300000);
    fs.writeFileSync(path.join(root, 'file'), contents);
    const repository = hg.open(root);
    await repository.add(['file']);
    await repository.commit('large');
    assert.ok((await repository.cat('file')) === contents, 'contents differ');
  });

  test('reads log entries with colons in the author and message', async () => {
    const root = initRepo('Team: Someone <test@example.com>');
    fs.writeFileSync(path.join(root, 'file'), 'one');
    const repository = hg.open(root);
    await repository.add(['file']);
    await repository.commit('fix: a: b');

    const [entry] = await repository.getLogEntries();
    assert.strictEqual(entry.author, 'Team: Someone <test@example.com>');
    assert.strictEqual(entry.branch, 'default');
    assert.strictEqual(entry.message, 'fix: a: b');
  });

  test('names a clone after a url with a trailing slash', async () => {
    const source = initRepo();
    const parent = tempDir();
    const cloned = await hg.clone(`${source}/`, parent);
    assert.strictEqual(cloned, path.join(parent, path.basename(source)));
  });

  test('committing clears only its own message box', async () => {
    const roots = [initRepo(), initRepo()];
    const [first, second] = await Promise.all(roots.map(openRepository));
    fs.writeFileSync(path.join(roots[0], 'file'), 'one');
    execFileSync('hg', ['add', '-q', 'file'], { cwd: roots[0] });
    await first.status();
    first.sourceControl.inputBox.value = 'first message';
    second.sourceControl.inputBox.value = 'second message';

    await commandCenter.commitWithInput(first);
    assert.strictEqual(first.sourceControl.inputBox.value, '');
    assert.strictEqual(second.sourceControl.inputBox.value, 'second message');
  });

  test('"Push to..." reports a failed push', async () => {
    const window = vscode.window as any;
    const original = window.showQuickPick;
    window.showQuickPick = async (items: any) => (await items)[0];
    try {
      const failed = Promise.reject(new Error('push failed'));
      failed.catch(() => {}); // the old code left this unhandled
      await assert.rejects(
        commandCenter.pushTo({
          getPaths: async () => [{ name: 'default', url: '/remote' }],
          createPushOptions: async () => ({ autoUpdate: false }),
          push: () => failed,
        } as unknown as Repository),
        /push failed/,
      );
    } finally {
      window.showQuickPick = original;
    }
  });

  test('compares a file in the root commit with nothing', async () => {
    const root = initRepo();
    fs.writeFileSync(path.join(root, 'file'), 'one');
    execFileSync('hg', ['commit', '-q', '-A', '-m', 'root'], { cwd: root });
    const repository = await openRepository(root);
    const commit = await repository.getCommitDetails('0');
    assert.strictEqual(commit.parent1, undefined);

    const { diffToParent } = commandCenter.createLogMenuAPI(repository);
    await diffToParent(commit.files[0], commit);
    const { input } = vscode.window.tabGroups.activeTabGroup.activeTab!;
    assert.ok(input instanceof vscode.TabInputTextDiff, 'no diff opened');
    assert.strictEqual(JSON.parse(input.original.query).ref, 'null');
    assert.strictEqual(JSON.parse(input.modified.query).ref, commit.hash);
  });

  test('detects a repository without needing hg', () => {
    const root = initRepo();
    const nested = path.join(root, 'nested');
    fs.mkdirSync(nested);
    const detect = (main as any).workspaceHasRepository;
    assert.strictEqual(detect([root]), true);
    assert.strictEqual(detect([nested]), true);
    assert.strictEqual(detect([tempDir()]), false);
    assert.strictEqual(detect([]), false);
  });

  test('recognises paths inside a folder', () => {
    const posix = (parent: string, child: string) =>
      isSameOrInside(parent, child, path.posix);
    assert.ok(posix('/repo', '/repo'));
    assert.ok(posix('/repo', '/repo/a/b'));
    assert.ok(posix('/repo', '/repo/..name'));
    assert.ok(!posix('/repo', '/repo-other/a'));
    assert.ok(!posix('/repo', '/'));

    const win32 = (parent: string, child: string) =>
      isSameOrInside(parent, child, path.win32);
    assert.ok(win32('C:\\repo', 'c:\\repo\\a'));
    assert.ok(!win32('C:\\repo', 'd:\\repo\\a'));
    assert.ok(!win32('C:\\repo', 'c:\\other'));
  });
});
