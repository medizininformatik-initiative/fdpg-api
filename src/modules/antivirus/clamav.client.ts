import * as net from 'net';
import { INSTREAM_CHUNK_SIZE, MAX_REPLY_BYTES } from './antivirus.constants';

export enum ScanVerdict {
  Clean = 'CLEAN',
  Infected = 'INFECTED',
  Failure = 'FAILURE',
}

export interface ScanResult {
  verdict: ScanVerdict;
  /** Bare signature name, present only for an infected verdict. */
  signature?: string;
  /** Diagnostic detail for a failure. Log only, never returned to a client. */
  failureReason?: string;
  /** Raw daemon reply when one was received, preserved for diagnosis. */
  rawReply?: string;
  /**
   * The daemon stopped reading before the whole stream had been sent. Its reply is usually lost
   * with the connection, so this is the only durable evidence that the refusal came from the
   * daemon rather than from the network.
   */
  streamRefused?: boolean;
}

interface ExchangeResult {
  reply?: string;
  failure?: string;
  /** Set when the stream was cut short because the daemon had already answered. */
  truncated?: boolean;
  /** Set when the daemon stopped reading the stream before it was complete. */
  streamRefused?: boolean;
}

/** Shared between the read and the write side of one exchange. */
interface ExchangeState {
  answered: boolean;
  truncated: boolean;
  /** A write of the payload failed, so the daemon stopped reading mid-stream. */
  writeFailedMidStream: boolean;
  /** The absolute deadline for the whole exchange expired, so the socket was torn down. */
  deadlineExceeded: boolean;
}

const INFECTED_PATTERN = /^stream: (.+) FOUND$/;
const CLEAN_REPLY = 'stream: OK';

export interface ClamAvClientOptions {
  host: string;
  port: number;
  timeoutMs: number;
}

/**
 * Minimal clamd client speaking the NUL-delimited ('z'-prefixed) protocol over one TCP connection
 * per call. Two commands only: zINSTREAM to submit content and zPING for availability.
 *
 * Reply parsing is strict by design. Anything that is not exactly 'stream: OK' or a FOUND line is a
 * scanner failure; an unrecognised reply is never optimistically treated as clean. A trailing
 * newline before the terminator is therefore a failure, not a clean verdict.
 */
export class ClamAvClient {
  constructor(private readonly options: ClamAvClientOptions) {}

  async scan(payload: Buffer): Promise<ScanResult> {
    const { reply, failure, truncated, streamRefused } = await this.exchange(
      Buffer.from('zINSTREAM\0', 'ascii'),
      payload,
    );

    if (failure !== undefined) {
      return { verdict: ScanVerdict.Failure, failureReason: failure, rawReply: reply, streamRefused };
    }

    if (reply === CLEAN_REPLY) {
      // A clean verdict is only meaningful once the daemon has seen the whole stream. Answering
      // before that is not a verdict this client will accept.
      if (truncated) {
        return {
          verdict: ScanVerdict.Failure,
          failureReason: 'daemon answered clean before the whole stream was sent',
          rawReply: reply,
        };
      }

      return { verdict: ScanVerdict.Clean, rawReply: reply };
    }

    const infected = INFECTED_PATTERN.exec(reply);
    if (infected) {
      return { verdict: ScanVerdict.Infected, signature: infected[1], rawReply: reply };
    }

    return { verdict: ScanVerdict.Failure, failureReason: 'unrecognised daemon reply', rawReply: reply };
  }

  /** Availability probe. Never throws: any failure is reported as unavailable. */
  async ping(): Promise<boolean> {
    try {
      const { reply } = await this.exchange(Buffer.from('zPING\0', 'ascii'));
      return reply === 'PONG';
    } catch {
      return false;
    }
  }

  private async exchange(command: Buffer, payload?: Buffer): Promise<ExchangeResult> {
    const state: ExchangeState = {
      answered: false,
      truncated: false,
      writeFailedMidStream: false,
      deadlineExceeded: false,
    };

    const socket = net.createConnection({ host: this.options.host, port: this.options.port });
    // Attached for the lifetime of the socket, so a late error at any stage cannot reach the
    // process as an unhandled 'error' event.
    socket.on('error', () => undefined);

    // The absolute deadline for the whole exchange: connecting, streaming the payload and reading
    // the verdict. It is armed once and never rearmed. The socket timeout below is an idle
    // timeout that every arriving byte resets, so on its own it would let a daemon trickling data
    // hold a scan open for as long as it liked.
    const deadline = setTimeout(() => {
      state.deadlineExceeded = true;
      socket.destroy();
    }, this.options.timeoutMs);

    try {
      try {
        await this.awaitConnect(socket);
      } catch (error) {
        return {
          failure: state.deadlineExceeded ? this.deadlineFailure() : `connection failed: ${(error as Error).message}`,
        };
      }

      const replyPromise = this.readReply(socket, state);
      const writePromise = this.write(socket, command, payload, state);

      const exchange = await replyPromise;

      // Releasing the socket here also unblocks a write stalled behind a daemon that stopped
      // reading, so a wedged daemon cannot hold the request past the deadline.
      socket.destroy();
      const writeError = await writePromise;

      // Reported ahead of everything else: once the deadline has torn the socket down, the read
      // and write failures that follow describe that teardown rather than the daemon, and the
      // refusal signal in particular would be wrong.
      if (state.deadlineExceeded) {
        return { failure: this.deadlineFailure(), reply: exchange.reply };
      }

      // The daemon may answer and close mid-stream, for example on its own stream size limit, so a
      // write failure is only reported when no reply was received. Aborting the connection costs
      // the reply as well: the operating system discards what it has buffered, which is why the
      // refusal itself is reported rather than inferred from a reply that is usually gone.
      if (exchange.failure !== undefined && writeError !== undefined) {
        return {
          failure: `${exchange.failure}; write failed: ${writeError.message}`,
          reply: exchange.reply,
          streamRefused: state.writeFailedMidStream,
        };
      }

      return { ...exchange, truncated: state.truncated, streamRefused: state.writeFailedMidStream };
    } finally {
      clearTimeout(deadline);
      socket.destroy();
    }
  }

  private deadlineFailure(): string {
    return `timed out: the scan exceeded the ${this.options.timeoutMs}ms deadline`;
  }

  /**
   * Resolves once the socket is connected. The idle timeout armed here bounds a silent daemon
   * between bytes; it cannot extend the exchange, because the absolute deadline runs regardless.
   */
  private awaitConnect(socket: net.Socket): Promise<void> {
    return new Promise((resolve, reject) => {
      socket.setTimeout(this.options.timeoutMs);

      const settle = (handler: () => void) => {
        socket.removeListener('connect', onConnect);
        socket.removeListener('error', onError);
        socket.removeListener('timeout', onTimeout);
        socket.removeListener('close', onClose);
        handler();
      };

      const onConnect = () => settle(resolve);
      const onError = (error: Error) => settle(() => reject(error));
      const onTimeout = () => settle(() => reject(new Error(`connect timed out after ${this.options.timeoutMs}ms`)));
      const onClose = () => settle(() => reject(new Error('socket closed before the connection was established')));

      socket.once('connect', onConnect);
      socket.once('error', onError);
      socket.once('timeout', onTimeout);
      socket.once('close', onClose);
    });
  }

  /**
   * Reads bytes up to the NUL terminator, reassembling replies split across TCP segments.
   * End of stream before the terminator and a reply exceeding the bound are both failures.
   */
  private readReply(socket: net.Socket, state: ExchangeState): Promise<ExchangeResult> {
    return new Promise((resolve) => {
      const received: Buffer[] = [];
      let length = 0;
      let settled = false;

      const finish = (result: ExchangeResult) => {
        if (settled) {
          return;
        }
        settled = true;
        socket.removeListener('data', onData);
        socket.removeListener('error', onError);
        socket.removeListener('timeout', onTimeout);
        socket.removeListener('end', onEnd);
        socket.removeListener('close', onEnd);
        resolve(result);
      };

      const partialText = () => Buffer.concat(received, length).toString('utf8');

      const onData = (chunk: Buffer) => {
        // Stops the writer. A daemon that answers mid-stream stops reading and resets the
        // connection, and the reset discards the reply it has just sent before it can be read.
        state.answered = true;

        const terminatorIndex = chunk.indexOf(0);

        if (terminatorIndex === -1) {
          received.push(chunk);
          length += chunk.length;

          if (length > MAX_REPLY_BYTES) {
            finish({ failure: `daemon reply exceeded ${MAX_REPLY_BYTES} bytes without a terminator` });
          }
          return;
        }

        received.push(chunk.subarray(0, terminatorIndex));
        length += terminatorIndex;

        if (length > MAX_REPLY_BYTES) {
          finish({ failure: `daemon reply exceeded ${MAX_REPLY_BYTES} bytes without a terminator` });
          return;
        }

        finish({ reply: partialText() });
      };

      const onError = (error: Error) => finish({ failure: `socket error: ${error.message}`, reply: partialText() });
      const onTimeout = () =>
        finish({ failure: `read timed out after ${this.options.timeoutMs}ms`, reply: partialText() });
      const onEnd = () => finish({ failure: 'connection closed before the reply terminator', reply: partialText() });

      socket.on('data', onData);
      socket.once('error', onError);
      socket.once('timeout', onTimeout);
      socket.once('end', onEnd);
      socket.once('close', onEnd);
    });
  }

  /**
   * Writes the command and, for INSTREAM, the length-prefixed chunks followed by the zero-length
   * terminator. A zero-length payload sends the command and the terminator only, which the daemon
   * answers with a clean verdict.
   */
  private async write(
    socket: net.Socket,
    command: Buffer,
    payload: Buffer | undefined,
    state: ExchangeState,
  ): Promise<Error | undefined> {
    let streaming = false;

    try {
      await this.writeBuffer(socket, command);

      if (payload === undefined) {
        return undefined;
      }

      streaming = true;

      for (let offset = 0; offset < payload.length; offset += INSTREAM_CHUNK_SIZE) {
        if (state.answered) {
          state.truncated = true;
          return undefined;
        }

        const chunk = payload.subarray(offset, Math.min(offset + INSTREAM_CHUNK_SIZE, payload.length));
        const header = Buffer.alloc(4);
        header.writeUInt32BE(chunk.length, 0);

        await this.writeBuffer(socket, header);
        await this.writeBuffer(socket, chunk);
      }

      if (state.answered) {
        state.truncated = true;
        return undefined;
      }

      await this.writeBuffer(socket, Buffer.alloc(4));
      return undefined;
    } catch (error) {
      // Marked on this exit as well as on the one above, so "the daemon did not see the whole
      // stream" never depends on which of the two the writer happened to take.
      state.truncated = streaming;
      state.writeFailedMidStream = streaming && !state.answered;
      return error as Error;
    }
  }

  private writeBuffer(socket: net.Socket, buffer: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      if (socket.destroyed || socket.writableEnded) {
        reject(new Error('socket closed by the daemon'));
        return;
      }

      socket.write(buffer, (error) => (error ? reject(error) : resolve()));
    });
  }
}
