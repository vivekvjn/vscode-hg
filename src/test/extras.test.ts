import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { GutterAnnotationProvider } from '../annotations';
import { Hg } from '../hg';
import { findHg } from '../main';
import { Repository } from '../repository';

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

  teardown(() => {
    Object.assign(window, originals);
    disposables.forEach((d) => d.dispose());
    tempDirs.forEach((d) =>
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }),
    );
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
