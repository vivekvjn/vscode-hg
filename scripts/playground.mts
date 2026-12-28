// Creates repositories to try the extension on, which F5 opens:
//   .playground/project   the one to work in
//   .playground/server    the one it pulls from and pushes to
// Keeps what is there, unless run with --reset.

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const playground = path.resolve(import.meta.dirname, '..', '.playground');
const finished = path.join(playground, 'finished'); // written last
const server = path.join(playground, 'server');
const project = path.join(playground, 'project');

const ANNA = 'Anna Schmidt <anna@example.com>';
const BEN = 'Ben Okafor <ben@example.com>';
const YOU = 'Playground <playground@example.com>';

const env = { ...process.env, HGPLAIN: '1', HGENCODING: 'utf-8', HGRCPATH: '' };
const extensions = ['shelve', 'rebase', 'purge'].map((e) => `${e} =`);

function hg(root: string, ...args: string[]): string {
  try {
    return execFileSync('hg', args, { cwd: root, env, encoding: 'utf8' });
  } catch (e) {
    throw e.code === 'ENOENT'
      ? new Error('hg was not found. Install Mercurial first.')
      : e;
  }
}

type Files = Record<string, string | Buffer>;

function write(root: string, files: Files) {
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
}

/** The options for a commit by `user`, `daysAgo`. */
function by(user: string, daysAgo: number): string[] {
  const seconds = Math.floor(Date.now() / 1000 - daysAgo * 24 * 60 * 60);
  return ['-u', user, '-d', `${seconds} 0`];
}

/** Commits everything. */
function commit(
  root: string,
  daysAgo: number,
  user: string,
  message: string,
  files: Files = {},
) {
  write(root, files);
  hg(root, 'commit', '-A', '-q', ...by(user, daysAgo), '-m', message);
}

const greet = (greeting: string, extra = '') => `import { shout } from './text';

export function greet(name: string): string {
  return shout(\`${greeting}, \${name}\`);
}
${extra}`;

const farewell = `
export function farewell(name: string): string {
  return shout(\`Goodbye, \${name}\`);
}
`;

const colours = Array.from({ length: 60 }, (_, i) => `colour-${i + 1}`);
const icon = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function createServer() {
  const library = path.join(server, 'vendor', 'library');
  fs.mkdirSync(library, { recursive: true });
  hg(server, 'init');
  hg(library, 'init');

  commit(library, 60, ANNA, 'Add the library', {
    'library.ts': 'export const version = 1;\n',
  });

  commit(server, 50, ANNA, 'Start the project', {
    '.hgignore': 'syntax: glob\nbuild/\n*.log\n',
    'README.md': '# Greeter\n\nSays hello.\n',
    'src/greet.ts': greet('Hello'),
    'src/text.ts':
      'export const shout = (text: string) => `${text.toUpperCase()}!`;\n',
    'src/old.ts': 'export const unused = true;\n',
  });
  commit(server, 45, BEN, 'Add a list of colours', {
    'src/colours.txt': `${colours.join('\n')}\n`,
  });
  commit(server, 40, ANNA, 'Add the library as a subrepository', {
    '.hgsub': 'vendor/library = vendor/library\n',
  });
  hg(server, 'tag', ...by(ANNA, 39), 'v1.0');

  hg(server, 'branch', '-q', 'stable');
  commit(server, 35, BEN, 'Fix a typo in the README', {
    'README.md': '# Greeter\n\nSays hello, loudly.\n',
  });

  // conflicts with default
  hg(server, 'update', '-q', 'default');
  hg(server, 'branch', '-q', 'feature/polite');
  commit(server, 30, BEN, 'Greet politely', {
    'src/greet.ts': greet('Good day'),
  });

  // merges into default without conflicts
  hg(server, 'update', '-q', 'default');
  hg(server, 'branch', '-q', 'feature/docs');
  commit(
    server,
    28,
    ANNA,
    'Write a guide\n\nIt covers:\n- installing\n- greeting',
    {
      'docs/guide.md': '# Guide\n\nCall `greet` with a name.\n',
    },
  );

  hg(server, 'update', '-q', 'default');
  hg(server, 'branch', '-q', 'feature/finished');
  commit(server, 26, BEN, 'Say goodbye too', {
    'src/greet.ts': greet('Hello', farewell),
  });
  hg(
    server,
    'commit',
    '-q',
    '--close-branch',
    ...by(BEN, 26),
    '-m',
    'Close branch',
  );
  hg(server, 'update', '-q', 'default');
  hg(server, 'merge', '-q', '-r', 'max(branch("feature/finished"))');
  commit(server, 25, BEN, 'Merge feature/finished');

  commit(server, 20, ANNA, 'Greet more casually', {
    'src/greet.ts': greet('Hi', farewell),
  });
  hg(server, 'move', '-q', 'src/colours.txt', 'src/colors.txt');
  commit(server, 15, BEN, 'Rename colours to colors – für alle');
  commit(server, 10, ANNA, 'Add an icon and a file with a space in its name', {
    'images/icon.png': icon,
    'docs/release notes.md': '# Release notes\n\n## 1.1\n',
  });
  hg(server, 'bookmark', '-r', 'default', 'next-release');
}

function createProject() {
  hg(playground, 'clone', '-q', server, project);
  fs.appendFileSync(
    path.join(project, '.hg', 'hgrc'),
    `\n[ui]\nusername = ${YOU}\n\n[extensions]\n${extensions.join('\n')}\n`,
  );

  // to pull: these and the commits to push become two heads
  commit(server, 3, ANNA, 'Describe the icon', {
    'docs/icon.md': 'It is one pixel.\n',
  });
  commit(server, 2, BEN, 'Update the release notes', {
    'docs/release notes.md': '# Release notes\n\n## 1.1\n\n- An icon\n',
  });

  // to push
  commit(project, 2, YOU, 'Whisper as well', {
    'src/whisper.ts':
      'export const whisper = (text: string) => text.toLowerCase();\n',
  });
  commit(project, 1, YOU, 'Mention whispering', {
    'README.md': '# Greeter\n\nSays hello, or whispers it.\n',
  });

  // to unshelve
  write(project, {
    'src/text.ts': 'export const shout = (t: string) => `${t}!!`;\n',
  });
  hg(project, 'shelve', '-q', '-n', 'more-emphasis', '-m', 'More emphasis');

  // one uncommitted change of each kind
  const changed = [...colours];
  changed[4] = 'red';
  changed[29] = 'green';
  changed.splice(50, 3);
  write(project, {
    'src/colors.txt': `${changed.join('\n')}\n`,
    'src/added.ts': 'export const added = true;\n',
    'src/untracked.ts': 'export const untracked = true;\n',
    'notes/to do.txt': 'Try everything\n',
    'build/ignored.js': '// ignored\n',
    'debug.log': 'ignored\n',
  });
  hg(project, 'add', '-q', 'src/added.ts');
  hg(project, 'move', '-q', 'docs/release notes.md', 'docs/changes.md');
  hg(project, 'remove', '-q', 'src/old.ts');
  fs.rmSync(path.join(project, 'images', 'icon.png')); // missing
}

if (fs.existsSync(finished) && !process.argv.includes('--reset')) {
  console.log(`Using the playground in ${playground}`);
} else {
  fs.rmSync(playground, { recursive: true, force: true, maxRetries: 5 });
  fs.mkdirSync(playground);
  createServer();
  createProject();
  fs.writeFileSync(finished, '');
  console.log(`Created a playground in ${playground}`);
}
