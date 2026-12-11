import * as net from 'net';

export interface StubClamdBehaviour {
  /** Reply bytes sent once the request has been fully received. A NUL terminator is not added. */
  reply?: Buffer | string;
  /** Sends the reply in two segments to exercise reassembly. */
  splitAfter?: number;
  /** Closes the connection without replying. */
  closeWithoutReply?: boolean;
  /** Keeps the connection open and never replies, to exercise the read timeout. */
  neverReply?: boolean;
  /** Replies as soon as this many bytes have arrived, instead of after a quiet period. */
  replyAfterBytes?: number;
  /** Resets the connection right after replying, as a daemon refusing an oversize stream does. */
  resetAfterReply?: boolean;
  /**
   * Writes one byte of an unterminated reply on this interval and never finishes it. Keeps a
   * connection that an idle timeout alone would never close, so only an absolute deadline ends it.
   */
  trickleIntervalMs?: number;
  /**
   * Stops reading the connection once this many bytes have arrived, and never replies. The
   * writes of a client sending more than the socket buffers hold then stall on backpressure,
   * which no idle timeout observes because the stall is in the sending direction.
   */
  stopReadingAfterBytes?: number;
}

/**
 * Minimal clamd stand-in. Replies after a short quiet period rather than parsing the protocol, so
 * the same server covers INSTREAM and PING, and records every received byte for framing
 * assertions.
 */
export class StubClamdServer {
  private readonly server: net.Server;
  private readonly connections = new Set<net.Socket>();

  /** Bytes received per connection, in arrival order. */
  readonly received: Buffer[] = [];

  constructor(private readonly behaviour: StubClamdBehaviour) {
    this.server = net.createServer((socket) => {
      this.connections.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => this.connections.delete(socket));

      const chunks: Buffer[] = [];
      let quietTimer: NodeJS.Timeout;

      const respond = () => {
        this.received.push(Buffer.concat(chunks));

        if (this.behaviour.trickleIntervalMs !== undefined) {
          const trickle = setInterval(() => {
            if (socket.destroyed) {
              clearInterval(trickle);
              return;
            }
            socket.write('.');
          }, this.behaviour.trickleIntervalMs);
          socket.on('close', () => clearInterval(trickle));
          return;
        }

        if (this.behaviour.neverReply) {
          return;
        }

        if (this.behaviour.closeWithoutReply) {
          socket.end();
          return;
        }

        const reply = Buffer.isBuffer(this.behaviour.reply)
          ? this.behaviour.reply
          : Buffer.from(this.behaviour.reply ?? '', 'binary');

        if (this.behaviour.splitAfter !== undefined) {
          socket.write(reply.subarray(0, this.behaviour.splitAfter));
          setTimeout(() => {
            socket.write(reply.subarray(this.behaviour.splitAfter));
            socket.end();
          }, 15);
          return;
        }

        socket.write(reply);
        socket.end();
      };

      let total = 0;
      let answered = false;

      socket.on('data', (chunk) => {
        chunks.push(chunk);
        total += chunk.length;

        if (this.behaviour.stopReadingAfterBytes !== undefined) {
          if (total >= this.behaviour.stopReadingAfterBytes) {
            socket.pause();
          }
          return;
        }

        if (this.behaviour.replyAfterBytes !== undefined) {
          if (!answered && total >= this.behaviour.replyAfterBytes) {
            answered = true;
            this.received.push(Buffer.concat(chunks));
            socket.write(Buffer.from((this.behaviour.reply as string) ?? '', 'binary'));

            if (this.behaviour.resetAfterReply) {
              socket.resetAndDestroy();
            }
          }
          return;
        }

        clearTimeout(quietTimer);
        quietTimer = setTimeout(respond, 25);
      });
    });
  }

  async start(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return (this.server.address() as net.AddressInfo).port;
  }

  async stop(): Promise<void> {
    for (const socket of this.connections) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Connections the stub still holds open, for asserting that the client released its socket. */
  get openConnections(): number {
    return this.connections.size;
  }

  /** The bytes of the first connection, which is all every test here opens. */
  firstRequest(): Buffer {
    return this.received[0] ?? Buffer.alloc(0);
  }
}

/** A port nothing listens on, for the connection-refused case. */
export const findClosedPort = async (): Promise<number> => {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
};
