import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CommandCenter } from '../commands';
import { CurrentLineAnnotationProvider } from '../annotations';
import { Hg, HgFinder } from '../hg';
import * as main from '../main';
import { Repository } from '../repository';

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

  teardown(() => {
    disposables.forEach((d) => d.dispose());
    tempDirs.forEach((d) =>
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }),
    );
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
});
