import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Hg } from '../hg';
import * as main from '../main';
import { Repository, Status } from '../repository';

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

  teardown(() => {
    disposables.forEach((d) => d.dispose());
    tempDirs.forEach((d) => hg.close(d));
    tempDirs.forEach((d) =>
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 10 }),
    );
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
