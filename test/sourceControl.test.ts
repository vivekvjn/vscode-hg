import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Model } from '../src/model';
import { Repository } from '../src/repository';
import { removeFolders } from './removeFolders';

suite('Source control', () => {
  let model: Model;
  let root: string;
  let repository: Repository;

  const uri = (name: string) => vscode.Uri.file(path.join(root, name));
  const run = (...args: string[]) =>
    execFileSync('hg', args, { cwd: root, encoding: 'utf8' });
  const write = (name: string, contents = '') => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), contents);
  };

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension('vivekvijayan.hg');
    model = await extension!.activate();
  });

  setup(async () => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-hg-test-')),
    );
    run('init');
    write('file', 'first\n');
    run('commit', '-q', '-A', '-m', 'first', '-u', 'test');
    await model.tryOpenRepository(root);
    repository = model.getRepository(uri('.'))!;
    await repository.status();
  });

  teardown(async () => {
    await repository.status(); // let hg finish
    model.close(repository);
    await removeFolders(root);
  });

  // As here, the .hg folder isn't in the workspace when that is a subfolder
  test('notices commits made outside VS Code', async () => {
    write('file', 'second\n');
    await repository.status();
    assert.strictEqual(repository.isClean, false);
    await new Promise((resolve) => setTimeout(resolve, 500)); // start watching

    run('commit', '-q', '-m', 'second', '-u', 'test');
    const deadline = Date.now() + 12000;
    while (!repository.isClean && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.strictEqual(repository.isClean, true);
  });
});
