import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Hg } from '../hg';
import { HgCommandServer, parseHello } from '../hgserve';
import { findHg } from '../main';

suite('Command server', () => {
  let hgPath: string;
  let version: string;
  let tempDirs: string[];
  let hg: Hg;

  function initRepo(): string {
    const dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    tempDirs.push(dir);
    execFileSync('hg', ['init', dir]);
    return dir;
  }

  const setCommandMode = (mode: string | undefined) =>
    vscode.workspace
      .getConfiguration('hg')
      .update('commandMode', mode, vscode.ConfigurationTarget.Global);

  const serverOf = (root: string): HgCommandServer | undefined =>
    (hg as any).servers.get(root)?.server;

  async function waitFor(condition: () => boolean) {
    const deadline = Date.now() + 10000;
    while (!condition()) {
      assert.ok(Date.now() < deadline, 'timed out');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  suiteSetup(async () => {
    const outputChannel = vscode.window.createOutputChannel('Hg tests');
    ({ path: hgPath, version } = await findHg(undefined, outputChannel));
    outputChannel.dispose();
    await setCommandMode('server');
  });

  suiteTeardown(() => setCommandMode(undefined));

  setup(() => {
    tempDirs = [];
    hg = new Hg({ hgPath, version, enableInstrumentation: false });
  });

  teardown(async () => {
    const processes = [...(hg as any).servers.values()]
      .filter((entry) => entry.server)
      .map((entry) => entry.server.serverProcess);
    hg.dispose();
    // Windows can't delete a folder that a process is running in
    await waitFor(() =>
      processes.every((p) => p.exitCode !== null || p.signalCode !== null),
    );
    tempDirs.forEach((d) =>
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }),
    );
  });

  test('parses the first message with any extra lines', () => {
    const expected = {
      capabilities: ['getencoding', 'runcommand'],
      encoding: 'UTF-8',
    };
    const hello = 'capabilities: getencoding runcommand\nencoding: UTF-8';
    assert.deepStrictEqual(parseHello(hello), expected);
    assert.deepStrictEqual(parseHello(`${hello}\npid: 1`), expected);
    assert.deepStrictEqual(parseHello(`${hello}\npid: 1\npgid: 2`), expected);
    assert.throws(() => parseHello('nonsense'));
  });

  test('runs each command in its own repository', async () => {
    const roots = [initRepo(), initRepo()];
    const repositories = roots.map((root) => hg.open(root));
    await waitFor(() => roots.every((root) => !!serverOf(root)));

    for (const [i, repository] of repositories.entries()) {
      const { stdout } = await repository.run(['root']);
      assert.strictEqual(stdout.trim(), roots[i]);
    }
    const unopened = initRepo();
    assert.strictEqual(await hg.getRepositoryRoot(unopened), unopened);
  });

  test('handles non-ASCII contents and messages', async () => {
    const root = initRepo();
    const contents = 'x' + 'é'.repeat(100000);
    fs.writeFileSync(path.join(root, 'file'), contents);
    const repository = hg.open(root);
    await waitFor(() => !!serverOf(root));

    await repository.add(['file']);
    await repository.run(['commit', '-m', 'é', '-u', 'test']);
    assert.strictEqual(await repository.cat('file'), contents);
    assert.strictEqual(await repository.getLastCommitMessage(), 'é');
  });

  test('handles non-ASCII file names', async function () {
    if (process.platform === 'win32') {
      // Known bug, with or without the server: hg on Windows has file names in
      // the ANSI code page, but this extension treats them as UTF-8
      this.skip();
    }
    const root = initRepo();
    fs.writeFileSync(path.join(root, 'é.txt'), 'one');
    const repository = hg.open(root);
    await waitFor(() => !!serverOf(root));

    await repository.add(['é.txt']);
    const status = await repository.getStatus();
    assert.deepStrictEqual(
      status.map((s) => [s.status, s.path]),
      [['A', 'é.txt']],
    );
  });

  test('rejects waiting commands and carries on when the server dies', async () => {
    const root = initRepo();
    const repository = hg.open(root);
    await waitFor(() => !!serverOf(root));

    const server = serverOf(root)!;
    const waiting = server.runcommand(
      'debugshell',
      '--command',
      'import time; time.sleep(30)',
    );
    (server as any).serverProcess.kill('SIGKILL');
    await assert.rejects(waiting, /closed/);

    assert.strictEqual(serverOf(root), undefined);
    assert.strictEqual((await repository.run(['root'])).stdout.trim(), root);
  });

  test('stops the server when its repository closes', async () => {
    const root = initRepo();
    hg.open(root);
    await waitFor(() => !!serverOf(root));

    const { serverProcess } = serverOf(root) as any;
    hg.close(root);
    assert.strictEqual(serverOf(root), undefined);
    await waitFor(() => serverProcess.exitCode !== null);
  });

  test('starts and stops when the setting changes', async () => {
    const root = initRepo();
    hg.open(root);
    await waitFor(() => !!serverOf(root));
    try {
      await setCommandMode('cli');
      await waitFor(() => !serverOf(root));
    } finally {
      await setCommandMode('server');
    }
    await waitFor(() => !!serverOf(root));
  });

  test('fails to start without hg', async () => {
    await assert.rejects(
      HgCommandServer.start('/no/such/hg', initRepo(), () => {}),
      /ENOENT/,
    );
  });
});
