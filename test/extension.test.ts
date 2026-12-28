import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { findHg } from '../src/main';
import { Hg } from '../src/hg';
import { removeFolders } from './removeFolders';

const EXTENSION_ID = 'vivekvijayan.hg';

suite('Extension', () => {
  test('activates and registers its commands', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, 'extension not found');
    await extension.activate();

    // activate() finishes initialising in the background
    const deadline = Date.now() + 10000;
    let commands: string[] = [];
    while (Date.now() < deadline && !commands.includes('hg.refresh')) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      commands = await vscode.commands.getCommands(true);
    }

    const contributed: string[] =
      extension.packageJSON.contributes.commands.map((c) => c.command);
    const missing = contributed.filter((c) => !commands.includes(c));
    assert.deepStrictEqual(missing, []);
  });
});

suite('Hg', () => {
  let root: string;
  let hg: Hg;

  suiteSetup(async () => {
    const outputChannel = vscode.window.createOutputChannel('Hg tests');
    const info = await findHg(undefined, outputChannel);
    outputChannel.dispose();
    assert.match(info.version, /^\d+\.\d+/);
    hg = new Hg({
      hgPath: info.path,
      version: info.version,
      enableInstrumentation: false,
    });
  });

  setup(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    execFileSync('hg', ['init', root]);
    fs.appendFileSync(
      path.join(root, '.hg', 'hgrc'),
      '[ui]\nusername = Test <test@example.com>\n',
    );
  });

  teardown(async () => {
    hg.close(root); // Windows can't delete a folder with a server in it
    await removeFolders(root);
  });

  test('finds the repository root', async () => {
    const nested = path.join(root, 'nested');
    fs.mkdirSync(nested);
    assert.strictEqual(await hg.getRepositoryRoot(nested), root);
  });

  test('adds, commits and reports status', async () => {
    const repository = hg.open(root);
    const file = path.join(root, 'file.txt');
    const status = async () =>
      (await repository.getStatus()).map((s) => [s.status, s.path]);

    fs.writeFileSync(file, 'one\n');
    assert.deepStrictEqual(await status(), [['?', 'file.txt']]);

    await repository.add([file]);
    assert.deepStrictEqual(await status(), [['A', 'file.txt']]);

    await repository.commit('first commit');
    assert.deepStrictEqual(await status(), []);

    const [entry] = await repository.getLogEntries();
    assert.strictEqual(entry.message, 'first commit');

    fs.writeFileSync(file, 'two, longer\n');
    assert.deepStrictEqual(await status(), [['M', 'file.txt']]);
  });
});
