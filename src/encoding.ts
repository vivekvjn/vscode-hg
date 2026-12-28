import { execFile } from 'child_process';

const UTF8 = 'utf-8';

// Python's names for the Windows code pages that TextDecoder names differently
const DECODER_NAMES: { [codePage: string]: string } = {
  cp874: 'windows-874',
  cp932: 'shift_jis',
  cp936: 'gbk',
  cp949: 'euc-kr',
  cp950: 'big5',
  cp65001: UTF8,
};

/** The TextDecoder name for one of Python's encoding names. */
export function toDecoderName(pythonName: string): string {
  const name = pythonName.trim().toLowerCase();
  const decoderName =
    DECODER_NAMES[name] || name.replace(/^cp(125\d)$/, 'windows-$1');
  try {
    return new TextDecoder(decoderName).encoding;
  } catch (e) {
    return UTF8;
  }
}

/** TextDecoder names for the encodings that hg uses. */
export interface Encodings {
  text: string; // its input and output, and settings such as the username
  fileNames: string;
}

/**
 * The environment to run hg in. Windows programs share the system's code page,
 * so hg must read files such as .hgrc with that, unless HGENCODING is set.
 */
export function hgEnvironment(): NodeJS.ProcessEnv {
  return process.platform === 'win32'
    ? { ...process.env }
    : { HGENCODING: UTF8, ...process.env };
}

export async function findEncodings(hgPath: string): Promise<Encodings> {
  // on Windows, file names are in the code page whatever HGENCODING says
  const fileNames =
    process.platform === 'win32' ? await findCodePage(hgPath) : UTF8;
  const { HGENCODING } = process.env;
  return {
    text: HGENCODING ? toDecoderName(HGENCODING) : fileNames,
    fileNames,
  };
}

/** Asks hg, which uses and reports the code page when HGENCODING isn't set. */
function findCodePage(hgPath: string): Promise<string> {
  const env = { ...process.env };
  delete env.HGENCODING;
  return new Promise<string>((c) =>
    // ignore errors, as it exits with 1 if it finds problems such as no editor
    execFile(
      hgPath,
      ['debuginstall', '-T', '{encoding}'],
      { env, encoding: 'utf8' },
      (_, stdout) => c(toDecoderName(stdout || UTF8)),
    ),
  );
}

export function decode(data: Buffer, encoding: string): string {
  return encoding === UTF8
    ? data.toString('utf8') // unlike TextDecoder, keeps a byte order mark
    : new TextDecoder(encoding).decode(data);
}

const encoders = new Map<string, Map<string, Buffer>>();

/** Returns undefined if the encoding doesn't have all of the characters. */
export function encode(text: string, encoding: string): Buffer | undefined {
  if (encoding === UTF8) {
    return Buffer.from(text, 'utf8');
  }

  let encoder = encoders.get(encoding);
  if (!encoder) {
    encoder = createEncoder(encoding);
    encoders.set(encoding, encoder);
  }

  const encoded: Buffer[] = [];
  for (const char of text) {
    const bytes = encoder.get(char);
    if (!bytes) {
      return undefined;
    }
    encoded.push(bytes);
  }
  return Buffer.concat(encoded);
}

/** Inverts the decoder. Windows code pages have one or two bytes a character. */
function createEncoder(encoding: string): Map<string, Buffer> {
  const encoder = new Map<string, Buffer>();
  const decoder = new TextDecoder(encoding, { fatal: true });
  const add = (...bytes: number[]) => {
    try {
      const char = decoder.decode(Uint8Array.from(bytes));
      if ([...char].length === 1 && !encoder.has(char)) {
        encoder.set(char, Buffer.from(bytes));
      }
      return true;
    } catch (e) {
      return false;
    }
  };

  for (let first = 0; first < 0x100; first++) {
    if (!add(first)) {
      for (let second = 0x40; second < 0xff; second++) {
        add(first, second);
      }
    }
  }
  return encoder;
}
