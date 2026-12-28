import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Hg } from '../src/hg';
import * as main from '../src/main';
import { Repository, Status } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Performance', () => {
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

  async function waitFor(condition: () => boolean, retry = () => {}) {
    const deadline = Date.now() + 15000;
    while (!condition()) {
      assert.ok(Date.now() < deadline, 'timed out');
      retry();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  test('uses a server by default', async () => {
    const config = vscode.workspace.getConfiguration('hg');
    assert.strictEqual(config.inspect('commandMode')!.defaultValue, 'server');
  });

  test('keeps commands that can take long out of the server', async () => {
    const root = initRepo();
    fs.writeFileSync(path.join(root, 'file'), 'one');
    const repository = hg.open(root);
    const used: string[] = [];
    const runcommand = async (...args: string[]) => {
      used.push(args[0]);
      return { exitCode: 0, stdout: Buffer.of(), stderr: Buffer.of() };
    };
    (hg as any).servers.get(root).server = { runcommand, stop: () => {} };

    await repository.getStatus();
    await repository.run(['commit', '-A', '-m', 'one']);
    await repository.countOutgoing().catch(() => {});
    await repository.countIncoming().catch(() => {});
    await repository.pull().catch(() => {});
    await repository.push().catch(() => {});
    assert.deepStrictEqual(used, ['status']);
  });

  test('restarts servers when the settings of the user change', async () => {
    const variable = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
    const original = process.env[variable];
    const home = tempDir();
    const root = initRepo();
    process.env[variable] = home;
    let other: Hg;
    try {
      const { hgPath, version } = hg as any;
      other = new Hg({ hgPath, version, enableInstrumentation: false });
    } finally {
      process.env[variable] = original;
    }

    try {
      const server = () => (other as any).servers.get(root)?.server;
      other.open(root);
      await waitFor(() => !!server());
      const first = server();
      // again now and then, as the watcher takes a moment to start
      let nextWrite = 0;
      await waitFor(
        () => !!server() && server() !== first,
        () => {
          if (Date.now() > nextWrite) {
            fs.writeFileSync(path.join(home, '.hgrc'), `# ${nextWrite}`);
            nextWrite = Date.now() + 3000;
          }
        },
      );
    } finally {
      other.dispose();
    }
  });

  test('notices changes to .hgignore while using a server', async () => {
    const root = initRepo();
    const write = (name: string, contents = '') =>
      fs.writeFileSync(path.join(root, name), contents);
    write('file');
    execFileSync('hg', ['commit', '-q', '-A', '-m', 'one'], { cwd: root });
    ['one', 'two'].forEach((name) => write(name));

    const repository = hg.open(root);
    const server = () => (hg as any).servers.get(root)?.server;
    const untracked = async () =>
      (await repository.getStatus()).map(({ path }) => path);
    await waitFor(() => !!server());
    assert.deepStrictEqual(await untracked(), ['one', 'two']);

    write('.hgignore', 'one\n');
    assert.deepStrictEqual(await untracked(), ['.hgignore', 'two']);

    await waitFor(() => !!server());
    const current = server();
    assert.deepStrictEqual(await untracked(), ['.hgignore', 'two']);
    assert.strictEqual(server(), current); // kept while there is no change

    write('.hgignore', 'one\ntwo\n');
    assert.deepStrictEqual(await untracked(), ['.hgignore']);
  });

  test('stages without running hg, unless files are missing', async () => {
    const root = initRepo();
    ['a', 'b'].forEach((f) => fs.writeFileSync(path.join(root, f), 'one'));
    execFileSync('hg', ['commit', '-q', '-A', '-m', 'one'], { cwd: root });
    fs.writeFileSync(path.join(root, 'a'), 'two, longer');
    fs.rmSync(path.join(root, 'b'));
    const repository = await openRepository(root);
    const inner = (repository as any).repository;
    const run = inner.run.bind(inner);
    let runs = 0;
    inner.run = (...args: any[]) => {
      runs++;
      return run(...args);
    };
    const uri = (name: string) => vscode.Uri.file(path.join(root, name));
    const staged = () =>
      repository.stagingGroup.resources
        .map((r) => path.basename(r.resourceUri.fsPath) + r.status)
        .sort();

    await repository.stage(uri('a'));
    assert.strictEqual(runs, 0);
    assert.deepStrictEqual(staged(), [`a${Status.MODIFIED}`]);

    await repository.stage(uri('b'));
    assert.deepStrictEqual(staged(), [
      `a${Status.MODIFIED}`,
      `b${Status.DELETED}`,
    ]);
    assert.strictEqual(repository.workingDirectoryGroup.resources.length, 0);
  });
});
