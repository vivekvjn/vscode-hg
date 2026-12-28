import { spawn, ChildProcess } from 'child_process';
import { interaction } from './interaction';
import { EventEmitter } from 'vscode';

export interface Deferred<T> {
  resolve: (c: T) => any;
  reject: (e) => any;
  promise: Promise<T>;
}

export function defer<T>(): Deferred<T> {
  const deferred: Deferred<T> = Object.create(null);
  deferred.promise = new Promise<T>((resolve, reject) => {
    deferred.resolve = resolve;
    deferred.reject = reject;
  });
  return deferred;
}

export interface IExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

type Logger = (text: string) => void;

/** An `hg serve --cmdserver pipe` process, which runs commands in one repository. */
export class HgCommandServer {
  private running = true;
  private stopWhenQueueEmpty = false;
  private commandQueue: Deferred<IExecutionResult>[] = [];
  private channelProcessor: ChannelProcessor;

  private constructor(
    private serverProcess: ChildProcess,
    private encoding: BufferEncoding,
    private logger: Logger,
    private onUnexpectedExit: () => void,
  ) {
    this.channelProcessor = new ChannelProcessor(
      encoding,
      async (body, limit) => {
        const response = await interaction.handleChoices(body, limit);
        if (this.running) {
          await serverSendLineInput(serverProcess, encoding, response);
        }
      },
    );
    this.channelProcessor.event((result) => {
      this.commandQueue.shift()?.resolve(result);
      if (this.stopWhenQueueEmpty && this.commandQueue.length === 0) {
        this.stop();
      }
    });

    serverProcess.stdout!.on('data', (data: Buffer) =>
      this.channelProcessor.consume(data),
    );
    serverProcess.stderr!.on('data', (data: Buffer) => logger(`${data}`));
    // without a listener, writing to a dead server would be an uncaught error
    serverProcess.stdin!.on('error', (e) => logger(`cmdserve: ${e}\n`));
    serverProcess.on('exit', (code) => this.handleExit(code));
  }

  /**
   * Starts a server for the repository at `repository`.
   * `onUnexpectedExit` is called if it later exits without stop() being called.
   */
  public static async start(
    hgPath: string,
    repository: string,
    logger: Logger,
    onUnexpectedExit: () => void = () => {},
  ): Promise<HgCommandServer> {
    const serverProcess = spawn(
      hgPath,
      ['--config', 'ui.interactive=True', 'serve', '--cmdserver', 'pipe'],
      {
        cwd: repository,
        env: {
          HGENCODING: 'UTF-8', // allow user's env to overwrite this
          ...process.env,
          LC_ALL: 'en_US',
          LANG: 'en_US.UTF-8',
        },
      },
    );

    try {
      const hello = await readHello(serverProcess);
      const { capabilities, encoding } = parseHello(hello);
      if (!capabilities.includes('runcommand')) {
        throw new Error('runcommand not available');
      }
      return new HgCommandServer(
        serverProcess,
        Buffer.isEncoding(encoding) ? encoding : 'utf8',
        logger,
        onUnexpectedExit,
      );
    } catch (e) {
      serverProcess.kill();
      throw e;
    }
  }

  /** Stops the server, by default after the commands it has been sent. */
  public stop(force?: boolean) {
    if (!this.running) {
      return;
    }

    if (this.commandQueue.length && !force) {
      this.stopWhenQueueEmpty = true;
      return;
    }

    this.running = false;
    this.serverProcess.stdin!.end();
    this.rejectQueue();
  }

  /** Run a command */
  public runcommand(...args: string[]): Promise<IExecutionResult> {
    if (!this.running) {
      return Promise.reject(new Error('hg command server is not running'));
    }

    const result = defer<IExecutionResult>();
    this.commandQueue.push(result);
    serverSendCommand(this.serverProcess, this.encoding, 'runcommand', args);
    return result.promise;
  }

  private handleExit(code: number | null) {
    if (!this.running) {
      return;
    }

    this.running = false;
    this.logger(`hg command server was closed unexpectedly: ${code}\n`);
    this.rejectQueue();
    this.onUnexpectedExit();
  }

  private rejectQueue() {
    const queue = this.commandQueue;
    this.commandQueue = [];
    queue.forEach((c) => c.reject(new Error('hg command server was closed')));
  }
}

/** Reads the message that the server sends when it starts. */
function readHello(serverProcess: ChildProcess): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const stream = new StreamReader();
    const onData = (data: Buffer) => stream.write(data);
    const errors: Buffer[] = [];
    const onError = (data: Buffer) => errors.push(data);
    const onExit = (code: number | null) =>
      reject(
        new Error(
          `hg command server exited with code ${code}: ${Buffer.concat(errors)}`,
        ),
      );

    serverProcess.stdout!.on('data', onData);
    serverProcess.stderr!.on('data', onError);
    serverProcess.on('error', reject);
    serverProcess.on('exit', onExit);

    const read = async () => {
      await stream.readChar(); // channel
      const length = await stream.readInt();
      const body = await stream.readString(length, 'ascii');
      serverProcess.stdout!.removeListener('data', onData);
      serverProcess.stderr!.removeListener('data', onError);
      serverProcess.removeListener('exit', onExit);
      resolve(body);
    };
    read().catch(reject);
  });
}

/** Parses the "name: value" lines of the server's first message. */
export function parseHello(hello: string): {
  capabilities: string[];
  encoding: string;
} {
  const capabilities = /^capabilities: (.*)$/m.exec(hello);
  const encoding = /^encoding: (.*)$/m.exec(hello);
  if (!capabilities || !encoding) {
    throw new Error('Unable to parse capabilities: ' + hello);
  }

  return {
    capabilities: capabilities[1].trim().split(' '),
    encoding: encoding[1].trim(),
  };
}

class ChannelProcessor extends EventEmitter<IExecutionResult> {
  private outputBodies: Buffer[];
  private errorBodies: Buffer[];
  private exitCode: number | undefined;
  private input: StreamReader;

  constructor(
    private encoding: BufferEncoding,
    private lineInputHandler: (body: string, limit: number) => Promise<void>,
  ) {
    super();
    this.input = new StreamReader();
    this.reset();
    this.process();
  }

  public consume(data: Buffer) {
    this.input.write(data);
  }

  private reset() {
    this.errorBodies = [];
    this.outputBodies = [];
    this.exitCode = undefined;
  }

  // a character can be split over two messages, so join before decoding
  private decode(bodies: Buffer[]): string {
    return Buffer.concat(bodies).toString(this.encoding);
  }

  private async process() {
    while (true) {
      const chan = await this.input.readChar();
      const length = await this.input.readInt();

      switch (chan) {
        case RESULT_CHANNEL:
          this.exitCode = await this.input.readInt();
          // logger.info(`hgserve:r:${this.exitCode}`);
          break;

        case LINE_CHANNEL:
          const body = this.decode(this.outputBodies);
          // logger.info(`hgserve:L:${body}`);
          await this.lineInputHandler(body, length);
          break;

        case OUTPUT_CHANNEL:
          const outputBody = await this.input.read(length);
          this.outputBodies.push(outputBody);
          break;

        case ERROR_CHANNEL:
          const errorBody = await this.input.read(length);
          this.errorBodies.push(errorBody);
          break;
      }

      if (this.exitCode !== undefined) {
        const stdout = this.decode(this.outputBodies);
        const stderr = this.decode(this.errorBodies);
        const result = <IExecutionResult>{
          stdout,
          stderr,
          exitCode: this.exitCode,
        };

        this.reset();
        this.fire(result);
      }
    }
  }
}

class StreamReader {
  private buffers: {
    data: Buffer;
    size: number;
  }[];
  private offset: number;
  private currentRead?: {
    remainingBytes: number;
    result: Deferred<Buffer>;
    chunks: Buffer[];
  };

  constructor() {
    this.buffers = [];
    this.offset = 0;
  }

  public write(data: Buffer) {
    this.buffers.push({
      data: data,
      size: data.byteLength,
    });
    if (this.currentRead) {
      this.continueRead();
    }
  }

  public async readChar(): Promise<string> {
    const buffer = await this.readBuffer(UINT8_SIZE);
    return String.fromCharCode(buffer.readUInt8(0));
  }

  public async readInt(): Promise<number> {
    const buffer = await this.readBuffer(UINT32_SIZE);
    return buffer.readUInt32BE(0);
  }

  public read(length: number): Promise<Buffer> {
    return length ? this.readBuffer(length) : Promise.resolve(Buffer.alloc(0));
  }

  public async readString(
    length: number,
    encoding: BufferEncoding,
  ): Promise<string> {
    const buffer = await this.readBuffer(length);
    return buffer.toString(encoding);
  }

  private async readBuffer(length: number): Promise<Buffer> {
    this.currentRead = {
      remainingBytes: length,
      chunks: [],
      result: defer<Buffer>(),
    };
    return this.continueRead();
  }

  private continueRead(): Promise<Buffer> {
    const currentRead = this.currentRead!;
    while (currentRead.remainingBytes > 0 && this.buffers.length > 0) {
      const { data, size } = this.buffers[0];
      const availableBytes = size - this.offset;
      const chunkSize = Math.min(availableBytes, currentRead.remainingBytes);
      const chunk = data.slice(this.offset, this.offset + chunkSize);
      if (availableBytes - chunkSize === 0) {
        this.buffers.shift();
        this.offset = 0;
      } else {
        this.offset += chunkSize;
      }
      currentRead.chunks.push(chunk);
      currentRead.remainingBytes -= chunkSize;
      if (currentRead.remainingBytes === 0) {
        const readBuffer = Buffer.concat(currentRead.chunks);
        currentRead.result.resolve(readBuffer);
        this.currentRead = undefined;
        break;
      }
    }
    return currentRead.result.promise;
  }
}

const UINT32_SIZE = 4;
const UINT8_SIZE = 1;

/** A length-prefixed block. The length is in bytes, not characters. */
function lengthPrefixed(data: Buffer): Buffer {
  const length = Buffer.alloc(UINT32_SIZE);
  length.writeUInt32BE(data.byteLength, 0);
  return Buffer.concat([length, data]);
}

function serverSendCommand(
  server: ChildProcess,
  encoding: BufferEncoding,
  cmd: string,
  args: string[],
): Promise<void> {
  return writeToStdin(
    server,
    Buffer.concat([
      Buffer.from(`${cmd}\n`, 'ascii'),
      lengthPrefixed(Buffer.from(args.join('\0'), encoding)),
    ]),
  );
}

function serverSendLineInput(
  server: ChildProcess,
  encoding: BufferEncoding,
  text: string,
): Promise<void> {
  return writeToStdin(
    server,
    lengthPrefixed(Buffer.from(`${text}\n`, encoding)),
  );
}

// a failed write is reported by stdin's error event and the server's exit
function writeToStdin(server: ChildProcess, buffer: Buffer): Promise<void> {
  return new Promise((c) => server.stdin!.write(buffer, () => c()));
}

const LINE_CHANNEL = 'L';
const RESULT_CHANNEL = 'r';
const OUTPUT_CHANNEL = 'o';
const ERROR_CHANNEL = 'e';
