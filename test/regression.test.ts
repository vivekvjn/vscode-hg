import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Hg } from '../src/hg';
import { findHg } from '../src/main';
import { Model } from '../src/model';
import { Repository } from '../src/repository';
import { toHgUri } from '../src/uri';
import { removeFolders } from './removeFolders';

suite('Regressions', () => {
  let hg: Hg;
  let root: string;
  let tempDirs: string[];
  let disposables: { dispose(): void }[];

  const run = (cwd: string, ...args: string[]) =>
    execFileSync('hg', args, { cwd, encoding: 'utf8' });

  const write = (name: string, contents: string) =>
    fs.writeFileSync(path.join(root, name), contents);

  const commit = (name: string, contents: string) => {
    write(name, contents);
    run(root, 'commit', '--addremove', '-m', `change ${name}`);
  };

  const uri = (name: string) => vscode.Uri.file(path.join(root, name));

  function initRepo(): string {
    const dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    tempDirs.push(dir);
    run(dir, 'init');
    fs.appendFileSync(
      path.join(dir, '.hg', 'hgrc'),
      '[ui]\nusername = Test <test@example.com>\nmerge = :fail\n',
    );
    return dir;
  }

  async function openRepository(): Promise<Repository> {
    const repository = new Repository(hg.open(root));
    disposables.push(repository);
    await repository.status();
    return repository;
  }

  suiteSetup(async () => {
    const outputChannel = vscode.window.createOutputChannel('Hg tests');
    const info = await findHg(undefined, outputChannel);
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
    root = initRepo();
  });

  teardown(async () => {
    disposables.forEach((d) => d.dispose());
    await removeFolders(...tempDirs);
  });

  suite('push that creates a remote branch', () => {
    const originalShowWarning = vscode.window.showWarningMessage;
    let prompts: number;
    let remote: string;

    const answerWith = (answer: string | undefined) => {
      (vscode.window as any).showWarningMessage = async () => {
        prompts++;
        return answer;
      };
    };
    const remoteCommits = () => run(remote, 'log', '-T', 'x').length;

    setup(() => {
      prompts = 0;
      remote = initRepo();
      commit('file', 'one');
      run(root, 'push', '-q', remote);
      run(root, 'branch', '-q', 'feature');
      commit('file', 'two, longer');
    });

    teardown(() => {
      (vscode.window as any).showWarningMessage = originalShowWarning;
    });

    test('pushes once allowed', async () => {
      const repository = await openRepository();
      answerWith('Allow');
      await repository.push(remote, { autoUpdate: false });
      assert.strictEqual(prompts, 1);
      assert.strictEqual(remoteCommits(), 2);
    });

    test('does not push when cancelled', async () => {
      const repository = await openRepository();
      answerWith(undefined);
      await repository.push(remote, { autoUpdate: false });
      assert.strictEqual(prompts, 1);
      assert.strictEqual(remoteCommits(), 1);
    });
  });

  suite('discarding during a merge', () => {
    const parentCount = () =>
      run(root, 'log', '-r', 'parents()', '-T', 'x').length;
    const read = (name: string) =>
      fs.readFileSync(path.join(root, name), 'utf8');

    setup(() => {
      write('a', 'base');
      commit('b', 'base');
      write('a', 'other a');
      commit('b', 'other b');
      run(root, 'update', '-q', '0');
      commit('c', 'local');
      run(root, 'merge', '-q');
    });

    test('discards only the chosen file', async () => {
      const repository = await openRepository();
      await repository.clean(uri('a'));
      assert.strictEqual(read('a'), 'base');
      assert.strictEqual(read('b'), 'other b');
      assert.strictEqual(parentCount(), 2);
    });

    test('discarding everything abandons the merge', async () => {
      const repository = await openRepository();
      await repository.cleanAll();
      assert.strictEqual(read('a'), 'base');
      assert.strictEqual(read('b'), 'base');
      assert.strictEqual(parentCount(), 1);
    });
  });

  test('discards a modified file outside a merge', async () => {
    write('b', 'base');
    commit('a', 'base');
    write('a', 'changed a');
    write('b', 'changed b');
    const repository = await openRepository();
    await repository.clean(uri('a'));
    assert.strictEqual(run(root, 'status'), 'M b\n');
  });

  suite('file system provider', () => {
    let model: Model;
    let repository: Repository;

    setup(async () => {
      commit('file', 'one');
      commit('file', 'two, longer');
      const extension = vscode.extensions.getExtension('vivekvijayan.hg');
      model = await extension!.activate();
      await model.tryOpenRepository(root);
      repository = model.getRepository(uri('file'))!;
      assert.ok(repository, 'repository not opened');
      disposables.push((model as any).getOpenRepository(repository));
      await repository.status();
    });

    const contentAt = async (ref: string) =>
      Buffer.from(
        await vscode.workspace.fs.readFile(toHgUri(uri('file'), ref)),
      ).toString();

    test('reads a file at a revision', async () => {
      const hash = run(root, 'log', '-r', '0', '-T', '{node}');
      assert.strictEqual(await contentAt(hash), 'one');
      assert.strictEqual(await contentAt('.'), 'two, longer');
    });

    test('is empty before the root commit', async () => {
      assert.strictEqual(await contentAt('null'), '');
    });

    test('refreshes the original after the repository changes', async () => {
      const original = repository.provideOriginalResource(uri('file'))!;
      const document = await vscode.workspace.openTextDocument(original);
      assert.strictEqual(document.getText(), 'two, longer');

      const changed = new Promise<void>((resolve) =>
        disposables.push(
          vscode.workspace.onDidChangeTextDocument((e) => {
            if (e.document === document) {
              resolve();
            }
          }),
        ),
      );
      // the refresh waits for focus, which a test window may not have
      if (!vscode.window.state.focused) {
        await vscode.commands.executeCommand('workbench.action.focusWindow');
      }
      commit('file', 'three, longer still');
      (model as any)._onDidChangeRepository.fire({
        repository,
        uri: uri('.hg/dirstate'),
      });
      await changed;
      assert.strictEqual(document.getText(), 'three, longer still');
    });
  });

  test('records a rename made in the editor', async () => {
    commit('a', 'one');
    const repository = await openRepository();
    const other = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hg-'));
    tempDirs.push(other);
    fs.renameSync(path.join(root, 'a'), path.join(root, 'b'));
    await (repository as any).onFileRename({
      files: [
        {
          oldUri: vscode.Uri.file(path.join(other, 'x')),
          newUri: vscode.Uri.file(path.join(other, 'y')),
        },
        { oldUri: uri('untracked'), newUri: uri('still-untracked') },
        { oldUri: uri('a'), newUri: uri('b') },
      ],
    });
    assert.strictEqual(run(root, 'status', '-C'), 'A b\n  a\nR a\n');
  });

  test('stages every file when calls overlap', async () => {
    const names = ['a', 'b', 'c', 'd'];
    names.forEach((name) => write(name, 'one'));
    run(root, 'commit', '--addremove', '-m', 'base');
    names.forEach((name) => write(name, 'two, longer'));

    const repository = await openRepository();
    await Promise.all(names.map((name) => repository.stage(uri(name))));

    const staged = repository.stagingGroup.resources.map((r) =>
      path.basename(r.resourceUri.fsPath),
    );
    assert.deepStrictEqual(staged.sort(), names);
    assert.strictEqual(repository.workingDirectoryGroup.resources.length, 0);
  });

  test('overlapping log queries each get their own result', async () => {
    commit('file', 'one');
    commit('file', 'two, longer');
    commit('file', 'three, longer still');

    const repository = await openRepository();
    const logs = await Promise.all(
      ['0', '1', '2'].map((revQuery) => repository.getLogEntries({ revQuery })),
    );
    assert.deepStrictEqual(
      logs.map(([entry]) => entry.revision),
      [0, 1, 2],
    );
  });
});
