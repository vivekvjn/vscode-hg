import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CurrentLineAnnotationProvider } from '../src/annotations';
import typedConfig from '../src/config';
import { humanise } from '../src/humanise';
import { Model } from '../src/model';
import { Operation, Repository } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Current line annotations', () => {
  const window = vscode.window as any;
  const original = {
    activeTextEditor: Object.getOwnPropertyDescriptor(
      window,
      'activeTextEditor',
    )!,
    visibleTextEditors: Object.getOwnPropertyDescriptor(
      window,
      'visibleTextEditors',
    )!,
  };
  let model: Model;
  let root: string;
  let repository: Repository;
  let provider: CurrentLineAnnotationProvider;
  let shown: string[]; // in the active editor
  let draws: number;
  let enabled: boolean;

  const hg = (...args: string[]) =>
    execFileSync('hg', args, { cwd: root, encoding: 'utf8' });
  const write = (name: string, contents: string) =>
    fs.writeFileSync(path.join(root, name), contents);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

  async function waitFor(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 15000; // starting hg is slow on Windows
    while (!condition() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function waitForText(expected: RegExp): Promise<void> {
    await waitFor(() => expected.test(shown.join()));
    assert.match(shown.join(), expected);
  }

  async function show(name: string): Promise<void> {
    const position = new vscode.Position(0, 0);
    const uri = vscode.Uri.file(path.join(root, name));
    const editor = {
      document: await vscode.workspace.openTextDocument(uri),
      selections: [new vscode.Selection(position, position)],
      setDecorations: (_type: any, decorations: any[]) => {
        draws++;
        shown = decorations.map((d) => d.renderOptions.after.contentText);
      },
    };
    shown = [];
    draws = 0;
    const define = (property: string, value: any) =>
      Object.defineProperty(window, property, {
        configurable: true,
        get: () => value,
      });
    define('activeTextEditor', editor);
    define('visibleTextEditors', [editor]);
  }

  // the one that the extension has started would draw as well
  const setExtensionsOwn = (value: boolean | undefined) =>
    vscode.workspace
      .getConfiguration('hg')
      .update(
        'lineAnnotationEnabled',
        value,
        vscode.ConfigurationTarget.Global,
      );

  function start() {
    provider = new CurrentLineAnnotationProvider(undefined as any, model);
  }

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension('vivekvijayan.hg');
    model = await extension!.activate();
    await setExtensionsOwn(false);
  });

  suiteTeardown(() => setExtensionsOwn(undefined));

  setup(async () => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    hg('init');
    fs.appendFileSync(
      path.join(root, '.hg', 'hgrc'),
      '[ui]\nusername = Me <me@example.com>\n',
    );
    write('.hgignore', 'ignored\n');
    write('file', 'one\ntwo\n');
    hg('commit', '-qAm', 'a | b', '-u', 'test', '-d', '2020-02-03 12:00');
    ['ignored', 'untracked', 'empty'].forEach((name) => write(name, ''));
    write('ignored', 'text');
    write('untracked', 'text');
    hg('add', 'empty');
    await model.tryOpenRepository(root);
    repository = model.getRepository(vscode.Uri.file(root))!;
    await repository.status();
    enabled = true;
    Object.defineProperty(typedConfig, 'lineAnnotationEnabled', {
      configurable: true,
      get: () => enabled,
    });
  });

  teardown(async () => {
    provider.dispose();
    delete (typedConfig as any).lineAnnotationEnabled;
    Object.entries(original).forEach(([name, property]) =>
      Object.defineProperty(window, name, property),
    );
    await repository.status(); // let hg finish
    model.close(repository);
    await removeFolders(root);
  });

  test('are on by default', () => {
    const config = vscode.workspace.getConfiguration('hg');
    assert.strictEqual(
      config.inspect('lineAnnotationEnabled')!.defaultValue,
      true,
    );
    start();
  });

  test('show without moving the cursor', async () => {
    await show('file');
    start();
    await waitForText(/^test, \d+ years ago • a \| b$/);
  });

  test('update after a commit', async () => {
    write('file', 'changed\ntwo\n');
    await repository.status();
    await show('file');
    start();
    await waitForText(/^You • Uncommitted changes$/);

    hg('commit', '-qm', 'second', '-u', 'test');
    await repository.status();
    await waitForText(/second$/);
  });

  test('say which lines are yours, and shorten long messages', async () => {
    write('file', 'changed\ntwo\n');
    hg('commit', '-qm', 'long '.repeat(20));
    await repository.status();
    await show('file');
    start();
    await waitForText(/^You, (just now|1 minute ago) • .{49}…$/);

    const uri = vscode.Uri.file(path.join(root, 'file'));
    const annotations = await repository.annotate(uri);
    assert.deepStrictEqual(
      annotations.map(({ user, isYou }) => [user, isYou]),
      [
        ['Me', true],
        ['test', false],
      ],
    );
  });

  test('say how long ago', () => {
    const now = new Date(2026, 0, 1);
    const after = (seconds: number) =>
      humanise.relativeTime(new Date(now.getTime() - seconds * 1000), now);
    const day = 24 * 60 * 60;
    assert.deepStrictEqual(
      [-5, 59, 60, 7200, day, 15 * day, 70 * day, 800 * day].map(after),
      [
        'just now',
        'just now',
        '1 minute ago',
        '2 hours ago',
        '1 day ago',
        '2 weeks ago',
        '2 months ago',
        '2 years ago',
      ],
    );
  });

  test('ask hg again only after a change', async () => {
    let annotations = 0;
    const listener = repository.onDidRunOperation((operation) => {
      annotations += operation === Operation.Annotate ? 1 : 0;
    });
    try {
      await show('file');
      start();
      await waitFor(() => shown.length > 0);
      await repository.status();
      await settle();
      assert.strictEqual(annotations, 1);
    } finally {
      listener.dispose();
    }
  });

  for (const name of ['untracked', 'ignored', 'empty', '.hg/requires']) {
    test(`leave out the file "${name}"`, async () => {
      await show(name);
      start();
      await waitFor(() => draws > 0);
      assert.ok(draws);
      assert.deepStrictEqual(shown, []);
    });
  }

  test('listen once, however often settings change', async () => {
    await show('file');
    start();
    const { disposable } = provider as any;
    provider.applyConfiguration();
    assert.strictEqual((provider as any).disposable, disposable);
  });

  test('disappear when turned off', async () => {
    await show('file');
    start();
    await waitFor(() => shown.length > 0);
    assert.strictEqual(shown.length, 1);

    enabled = false;
    provider.applyConfiguration();
    assert.deepStrictEqual(shown, []);
    await repository.status();
    await settle();
    assert.deepStrictEqual(shown, []);
  });
});
