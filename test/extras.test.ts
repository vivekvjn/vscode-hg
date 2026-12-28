import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { GutterAnnotationProvider } from '../src/annotations';
import { CommandCenter } from '../src/commands';
import { Hg, HgErrorCodes } from '../src/hg';
import { findHg } from '../src/main';
import { Repository } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Small extras', () => {
  let hg: Hg;
  let tempDirs: string[];
  let disposables: { dispose(): void }[];

  // Stand-ins for the dialogs, which would wait for someone to answer them
  const window = vscode.window as any;
  const originals = {
    showInformationMessage: window.showInformationMessage,
    showWarningMessage: window.showWarningMessage,
    showInputBox: window.showInputBox,
  };
  const messages: string[] = [];
  let answer: string | undefined;

  // The extension has already registered the commands, so call the methods
  const commandCenter: CommandCenter = Object.create(CommandCenter.prototype);

  const run = (cwd: string, ...args: string[]) =>
    execFileSync('hg', args, { cwd, encoding: 'utf8' });

  function initRepo(username = 'Test <test@example.com>'): string {
    const dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    tempDirs.push(dir);
    run(dir, 'init');
    if (username) {
      const hgrc = `[ui]\nusername = ${username}\n`;
      fs.appendFileSync(path.join(dir, '.hg', 'hgrc'), hgrc);
    }
    return dir;
  }

  function commit(root: string, name: string, contents: string) {
    fs.writeFileSync(path.join(root, name), contents);
    run(root, 'commit', '-q', '-A', '-m', `change ${name}`);
  }

  async function openRepository(root: string): Promise<Repository> {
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
    messages.length = 0;
    answer = undefined;
    const reply = async (message: string) => {
      messages.push(message);
      return answer;
    };
    window.showInformationMessage = reply;
    window.showWarningMessage = reply;
    window.showInputBox = () => reply('input');
  });

  teardown(async () => {
    Object.assign(window, originals);
    disposables.forEach((d) => d.dispose());
    await removeFolders(...tempDirs);
  });

  test('says when there is nothing to push', async () => {
    const [root, remote] = [initRepo(), initRepo()];
    commit(root, 'file', 'one');
    const repository = await openRepository(root);
    const push = () => repository.push(remote, { autoUpdate: false });

    await push();
    assert.strictEqual(run(remote, 'log', '-T', 'x'), 'x');
    assert.deepStrictEqual(messages, []);

    await push();
    assert.deepStrictEqual(messages, ['There is nothing to push.']);

    fs.writeFileSync(path.join(root, 'file'), 'two, longer');
    run(root, 'commit', '--secret', '-m', 'secret');
    await push();
    assert.match(messages[1], /Secret changesets left out: 1/);

    // hg exits with the same code when it only pushes a bookmark
    run(root, 'bookmark', '-r', '0', 'mark');
    await repository.push(remote, { autoUpdate: false, bookmarks: ['mark'] });
    assert.match(run(remote, 'bookmarks'), /mark/);
    assert.strictEqual(messages.length, 2);
  });

  suite('aborting a merge', () => {
    let root: string;
    const parentCount = () =>
      run(root, 'log', '-r', 'parents()', '-T', 'x').length;

    setup(() => {
      root = initRepo();
      commit(root, 'a', 'base');
      commit(root, 'b', 'other');
      run(root, 'update', '-q', '0');
      commit(root, 'c', 'local');
    });

    test('returns to the commit before it', async () => {
      run(root, 'merge', '-q');
      const repository = await openRepository(root);
      await commandCenter.mergeAbort(repository);
      assert.strictEqual(parentCount(), 2, 'aborted without confirmation');

      answer = 'Abort Merge';
      await commandCenter.mergeAbort(repository);
      assert.strictEqual(parentCount(), 1);
      assert.strictEqual(repository.repoStatus!.isMerge, false);
      assert.strictEqual(run(root, 'status'), '');
    });

    test('reports when there is none', async () => {
      const repository = await openRepository(root);
      await assert.rejects(repository.mergeAbort(), {
        hgErrorCode: HgErrorCodes.NoMergeInProgress,
      });
    });
  });

  suite('without a username', () => {
    const NAMES = ['HGRCPATH', 'HGUSER', 'EMAIL'];
    let original: (string | undefined)[];
    let repository: Repository;

    setup(async () => {
      original = NAMES.map((name) => process.env[name]);
      NAMES.forEach((name) => delete process.env[name]);
      process.env.HGRCPATH = ''; // ignore the settings of this machine

      const root = initRepo('');
      fs.writeFileSync(path.join(root, 'file'), 'one');
      run(root, 'add', '-q', 'file');
      repository = await openRepository(root);
      repository.sourceControl.inputBox.value = 'message';
    });

    teardown(() =>
      NAMES.forEach((name, i) => {
        if (original[i] === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = original[i];
        }
      }),
    );

    test('asks for one, saves it and commits', async () => {
      answer = ' José <jose@example.com> ';
      await commandCenter.commitWithInput(repository);
      const [entry] = await repository.getLogEntries();
      assert.strictEqual(entry.author, 'José <jose@example.com>');
      assert.strictEqual(entry.message, 'message');
      assert.deepStrictEqual(messages, ['input']);
      assert.strictEqual(repository.sourceControl.inputBox.value, '');
    });

    test('keeps the message when none is given', async () => {
      await commandCenter.commitWithInput(repository);
      assert.strictEqual(repository.workingDirectoryGroup.resources.length, 1);
      assert.strictEqual(repository.sourceControl.inputBox.value, 'message');
    });
  });

  test('copies the full hash of an annotated line', async () => {
    const root = initRepo();
    commit(root, 'file', 'one\n');
    const hash = run(root, 'log', '-T', '{node}');
    const uri = vscode.Uri.file(path.join(root, 'file'));
    const repository = await openRepository(root);
    const [annotation] = await repository.annotate(uri);
    assert.strictEqual(annotation.hash, hash);

    const { value } = GutterAnnotationProvider.prototype.hoverForAnnotation(
      annotation,
      uri,
    );
    assert.ok(value.startsWith(`[${hash.slice(0, 12)}](`), value);
    const link = /command:(hg\.copyHash)\?(\S+)/.exec(value)!;
    const args = JSON.parse(decodeURIComponent(link[2]));

    const clipboard = await vscode.env.clipboard.readText();
    try {
      await vscode.commands.executeCommand(link[1], ...args);
      assert.strictEqual(await vscode.env.clipboard.readText(), hash);
    } finally {
      await vscode.env.clipboard.writeText(clipboard);
    }
  });
});
