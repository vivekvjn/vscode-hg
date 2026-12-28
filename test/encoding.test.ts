import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { decode, encode, toDecoderName } from '../src/encoding';
import { Hg, Repository } from '../src/hg';
import { findHg } from '../src/main';
import { removeFolders } from './removeFolders';

suite('Encodings', () => {
  let hgPath: string;
  let version: string;
  let tempDir: string;
  let root: string;
  let hg: Hg;

  // the test machine's own encoding, which is what its .hgrc files have
  const NATIVE = process.platform === 'win32' ? 'latin1' : 'utf8';

  function initRepo(
    name: string,
    encoding: BufferEncoding,
    username = 'José <jose@example.com>',
  ): string {
    const dir = path.join(tempDir, name);
    fs.mkdirSync(dir);
    execFileSync('hg', ['init'], { cwd: dir });
    fs.appendFileSync(
      path.join(dir, '.hg', 'hgrc'),
      Buffer.from(`[ui]\nusername = ${username}\n`, encoding),
    );
    return dir;
  }

  const created: Hg[] = [];
  function createHg(): Hg {
    const hg = new Hg({ hgPath, version, enableInstrumentation: false });
    created.push(hg);
    return hg;
  }

  const setCommandMode = (mode: string | undefined) =>
    vscode.workspace
      .getConfiguration('hg')
      .update('commandMode', mode, vscode.ConfigurationTarget.Global);

  const status = async (repository: Repository) =>
    (await repository.getStatus()).map((s) => `${s.status} ${s.path}`).sort();

  suiteSetup(async () => {
    const outputChannel = vscode.window.createOutputChannel('Hg tests');
    ({ path: hgPath, version } = await findHg(undefined, outputChannel));
    outputChannel.dispose();
  });

  setup(() => {
    tempDir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    root = initRepo('dépôt', NATIVE);
  });

  teardown(async () => {
    created.splice(0).forEach((hg) => hg.dispose());
    await removeFolders(tempDir);
  });

  for (const mode of ['cli', 'server']) {
    test(`handles names and messages in ${mode} mode`, async () => {
      await setCommandMode(mode);
      hg = createHg();
      let serverProcess: any;
      try {
        const repository = hg.open(root);
        if (mode === 'server') {
          const deadline = Date.now() + 10000;
          while (!(hg as any).servers.get(root)?.server) {
            assert.ok(Date.now() < deadline, 'timed out');
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          serverProcess = (hg as any).servers.get(root).server.serverProcess;
        }
        assert.strictEqual(await hg.getRepositoryRoot(root), root);

        const write = (name: string, contents: string) =>
          fs.writeFileSync(path.join(root, name), contents);
        write('café.txt', 'crème');
        write('naïve.txt', 'one');
        assert.deepStrictEqual(await status(repository), [
          '? café.txt',
          '? naïve.txt',
        ]);

        await repository.add(['café.txt']);
        await repository.addRemove(['naïve.txt']);
        assert.deepStrictEqual(await status(repository), [
          'A café.txt',
          'A naïve.txt',
        ]);

        await repository.commit('déjà vu', { fileList: ['café.txt'] });
        assert.deepStrictEqual(await status(repository), ['A naïve.txt']);
        // the contents and message are UTF-8, unlike the name
        assert.strictEqual(await repository.cat('café.txt'), 'crème');
        const log = await repository.getLogEntries({ filePaths: ['café.txt'] });
        assert.deepStrictEqual(
          log.map((entry) => [entry.author, entry.message]),
          [['José <jose@example.com>', 'déjà vu']],
        );
        assert.strictEqual(await repository.getLastCommitMessage(), 'déjà vu');

        write('café.txt', 'changed');
        await repository.forget(['naïve.txt']);
        await repository.revert(['café.txt']);
        assert.deepStrictEqual(await status(repository), ['? naïve.txt']);
      } finally {
        hg.dispose();
        while (serverProcess && serverProcess.exitCode === null) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await setCommandMode(undefined);
      }
    });
  }

  test('commits a message that the code page does not have', async () => {
    const repository = createHg().open(
      initRepo('ascii', NATIVE, 'Test <test@example.com>'),
    );
    fs.writeFileSync(path.join(repository.root, 'file'), 'one');
    await repository.add(['file']);
    await repository.commit('日本 é');
    const [entry] = await repository.getLogEntries();
    assert.strictEqual(entry.message, '日本 é');
    assert.strictEqual(await repository.getLastCommitMessage(), '日本 é');
  });

  test('uses HGENCODING when it is set', async () => {
    const original = process.env.HGENCODING;
    process.env.HGENCODING = 'cp1251';
    try {
      hg = createHg();
      const repository = hg.open(
        initRepo('cyrillic', 'latin1', 'Test <test@example.com>'),
      );
      const { root } = repository;
      // 'Иван' in cp1251, which would not be valid UTF-8
      const username = Buffer.from([0xc8, 0xe2, 0xe0, 0xed]);
      fs.appendFileSync(
        path.join(root, '.hg', 'hgrc'),
        Buffer.concat([Buffer.from('username = '), username]),
      );
      fs.writeFileSync(path.join(root, 'file'), 'one');
      await repository.add(['file']);
      await repository.commit('Привет');

      const [entry] = await repository.getLogEntries();
      assert.strictEqual(entry.author, 'Иван');
      assert.strictEqual(entry.message, 'Привет');
      const { stdout } = await repository.run(['log', '-T', '{desc}']);
      assert.strictEqual(stdout, 'Привет');
    } finally {
      hg.dispose();
      if (original === undefined) {
        delete process.env.HGENCODING;
      } else {
        process.env.HGENCODING = original;
      }
    }
  });

  test('decodes file names with the encoding that hg uses', async function () {
    if (process.platform !== 'linux') {
      this.skip(); // only Linux allows a file name to be any bytes
    }
    const name = Buffer.from('caf\xe9.txt', 'latin1');
    fs.writeFileSync(Buffer.concat([Buffer.from(`${root}/`), name]), 'one');
    hg = createHg();
    (hg as any).encodings = Promise.resolve({
      text: 'utf-8',
      fileNames: 'windows-1252',
    });
    assert.deepStrictEqual(await status(hg.open(root)), ['? café.txt']);
    hg.dispose();
  });

  test('converts from and to the code pages of Windows', () => {
    assert.strictEqual(toDecoderName('cp1252'), 'windows-1252');
    assert.strictEqual(toDecoderName('cp1251\n'), 'windows-1251');
    assert.strictEqual(toDecoderName('cp932'), 'shift_jis');
    assert.strictEqual(toDecoderName('utf-8'), 'utf-8');
    assert.strictEqual(toDecoderName('unknown'), 'utf-8');

    const bytes = (...values: number[]) => Buffer.from(values);
    assert.strictEqual(decode(bytes(0xe9), 'windows-1252'), 'é');
    assert.strictEqual(decode(bytes(0x93, 0xfa), 'shift_jis'), '日');
    // keeps the byte order mark, which is part of a file's contents
    assert.strictEqual(decode(Buffer.from('\ufeffé'), 'utf-8'), '\ufeffé');

    assert.deepStrictEqual(encode('é€', 'windows-1252'), bytes(0xe9, 0x80));
    assert.deepStrictEqual(encode('a日', 'shift_jis'), bytes(0x61, 0x93, 0xfa));
    assert.deepStrictEqual(encode('é', 'utf-8'), bytes(0xc3, 0xa9));
    assert.strictEqual(encode('日', 'windows-1252'), undefined);
  });
});
