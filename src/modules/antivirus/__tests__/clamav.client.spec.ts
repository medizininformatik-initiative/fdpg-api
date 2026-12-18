import * as net from 'net';
import { ClamAvClient, ScanVerdict } from '../clamav.client';
import { INSTREAM_CHUNK_SIZE, MAX_REPLY_BYTES } from '../antivirus.constants';
import { StubClamdServer, findClosedPort } from './stub-clamd.server';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const clientFor = (port: number, timeoutMs = 2000) => new ClamAvClient({ host: '127.0.0.1', port, timeoutMs });

const eventually = async (predicate: () => boolean, timeoutMs = 2000): Promise<boolean> => {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit && !predicate()) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
};

describe('ClamAvClient', () => {
  let server: StubClamdServer | undefined;

  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  const start = async (behaviour: ConstructorParameters<typeof StubClamdServer>[0]) => {
    server = new StubClamdServer(behaviour);
    return server.start();
  };

  describe('reply interpretation', () => {
    it('reads "stream: OK" as clean', async () => {
      const port = await start({ reply: 'stream: OK\0' });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Clean);
    });

    it('reads a FOUND reply as infected and keeps only the bare signature name', async () => {
      const port = await start({ reply: 'stream: Eicar-Test-Signature FOUND\0' });
      const result = await clientFor(port).scan(Buffer.from(EICAR));

      expect(result.verdict).toBe(ScanVerdict.Infected);
      expect(result.signature).toBe('Eicar-Test-Signature');
    });

    it('treats a daemon ERROR reply as a scanner failure and preserves the raw text', async () => {
      const port = await start({ reply: 'INSTREAM size limit exceeded. ERROR\0' });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.rawReply).toBe('INSTREAM size limit exceeded. ERROR');
    });

    it('treats a trailing newline before the terminator as a failure, not a clean verdict', async () => {
      const port = await start({ reply: 'stream: OK\n\0' });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
    });

    it('treats an unrecognised reply as a failure', async () => {
      const port = await start({ reply: 'something else entirely\0' });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
    });

    it('parses a long signature name below the reply bound', async () => {
      const signature = 'A'.repeat(600);
      const port = await start({ reply: `stream: ${signature} FOUND\0` });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Infected);
      expect(result.signature).toBe(signature);
    });
  });

  describe('reply reading bounds', () => {
    it('reassembles a reply split across TCP segments', async () => {
      const port = await start({ reply: 'stream: OK\0', splitAfter: 8 });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Clean);
    });

    it('fails when the connection closes before the terminator', async () => {
      const port = await start({ reply: 'stream: OK' });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.rawReply).toBe('stream: OK');
    });

    it('fails when no reply arrives at all', async () => {
      const port = await start({ closeWithoutReply: true });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
    });

    it('fails when the reply exceeds the bound without a terminator', async () => {
      const port = await start({ reply: 'z'.repeat(MAX_REPLY_BYTES + 50) });
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.failureReason).toContain(`${MAX_REPLY_BYTES} bytes`);
    });
  });

  describe('connectivity', () => {
    it('fails when the connection is refused and records the cause', async () => {
      const port = await findClosedPort();
      const result = await clientFor(port).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.failureReason).toContain('connection failed');
    });

    it('fails after the configured timeout rather than hanging on an unresponsive daemon', async () => {
      const port = await start({ neverReply: true });

      const startedAt = Date.now();
      const result = await clientFor(port, 200).scan(Buffer.from('content'));

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.failureReason).toContain('timed out');
      expect(Date.now() - startedAt).toBeLessThan(2000);
    });
  });

  /**
   * The socket timeout is an idle timeout: every byte that arrives rearms it. A daemon that sends
   * something occasionally therefore satisfies it forever, so the bound on a scan has to be an
   * absolute deadline over the whole exchange rather than a gap between bytes.
   */
  describe('absolute deadline', () => {
    const TRICKLE_MS = 40;
    const DEADLINE_MS = 400;
    // Larger than the socket buffers, so a daemon that stops reading stalls the writer.
    const STALLING_PAYLOAD = Buffer.alloc(2 * 1024 * 1024, 0x41);

    it('ends the scan on the deadline when the daemon trickles bytes below the idle timeout', async () => {
      const port = await start({ trickleIntervalMs: TRICKLE_MS });

      const startedAt = Date.now();
      const result = await clientFor(port, DEADLINE_MS).scan(Buffer.from('content'));
      const elapsed = Date.now() - startedAt;

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.failureReason).toContain('deadline');
      // Long enough to prove the idle timeout never fired, short enough to prove the deadline did.
      expect(elapsed).toBeGreaterThan(TRICKLE_MS * 2);
      expect(elapsed).toBeLessThan(DEADLINE_MS * 4);
    }, 15_000);

    it('does not report a deadline expiry as a daemon stream refusal', async () => {
      const port = await start({ trickleIntervalMs: TRICKLE_MS });

      const result = await clientFor(port, DEADLINE_MS).scan(Buffer.alloc(INSTREAM_CHUNK_SIZE * 64, 0x41));

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.streamRefused).toBeFalsy();
    }, 15_000);

    it('never reports a clean verdict when the deadline expired', async () => {
      const port = await start({ trickleIntervalMs: TRICKLE_MS });

      const result = await clientFor(port, DEADLINE_MS).scan(Buffer.from('content'));

      expect(result.verdict).not.toBe(ScanVerdict.Clean);
    }, 15_000);

    it('releases the socket when the deadline expires', async () => {
      const port = await start({ trickleIntervalMs: TRICKLE_MS });

      await clientFor(port, DEADLINE_MS).scan(Buffer.from('content'));

      expect(await eventually(() => server.openConnections === 0)).toBe(true);
    }, 15_000);

    /**
     * The connecting phase. net.createConnection is replaced with a socket that never connects,
     * because an address that silently drops the handshake is a property of the network rather
     * than something a test can own. The socket's own idle timeout is suppressed as well, so the
     * absolute deadline is the only thing left that can end the attempt.
     */
    it('ends the attempt on the deadline when the connection never completes', async () => {
      const stalled = new net.Socket();
      const createConnection = jest.spyOn(net, 'createConnection').mockReturnValue(stalled);
      jest.spyOn(stalled, 'setTimeout').mockReturnValue(stalled);

      try {
        const startedAt = Date.now();
        const result = await clientFor(1, DEADLINE_MS).scan(Buffer.from('content'));
        const elapsed = Date.now() - startedAt;

        expect(result.verdict).toBe(ScanVerdict.Failure);
        expect(result.failureReason).toContain('deadline');
        expect(elapsed).toBeGreaterThanOrEqual(DEADLINE_MS - 50);
        expect(elapsed).toBeLessThan(DEADLINE_MS * 4);
        expect(stalled.destroyed).toBe(true);
      } finally {
        createConnection.mockRestore();
        stalled.destroy();
      }
    }, 15_000);

    /**
     * The streaming phase. The daemon stops reading after the first chunk, so the writes stall on
     * backpressure with nothing arriving to observe. Write activity refreshes the idle timeout, so
     * the last successful write always pushes it past the absolute deadline.
     */
    it('ends a scan whose stream the daemon has stopped reading', async () => {
      const port = await start({ stopReadingAfterBytes: INSTREAM_CHUNK_SIZE });

      const startedAt = Date.now();
      const result = await clientFor(port, DEADLINE_MS).scan(STALLING_PAYLOAD);
      const elapsed = Date.now() - startedAt;

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.failureReason).toContain('deadline');
      expect(elapsed).toBeLessThan(DEADLINE_MS * 4);
    }, 15_000);

    /**
     * Hands back the sockets the client opens. A stub that has stopped reading cannot report the
     * client closing, because it processes no further bytes from that connection, so the client's
     * own socket is the only place the release is observable in this phase.
     */
    const capturingSockets = () => {
      const real = net.createConnection;
      const sockets: net.Socket[] = [];
      const spy = jest.spyOn(net, 'createConnection').mockImplementation(((...args: unknown[]) => {
        const socket = (real as (...passed: unknown[]) => net.Socket)(...args);
        sockets.push(socket);
        return socket;
      }) as unknown as typeof net.createConnection);

      return { sockets, restore: () => spy.mockRestore() };
    };

    it('does not report a stream stalled by the deadline as a daemon refusal, and releases the socket', async () => {
      const port = await start({ stopReadingAfterBytes: INSTREAM_CHUNK_SIZE });
      const { sockets, restore } = capturingSockets();

      try {
        const result = await clientFor(port, DEADLINE_MS).scan(STALLING_PAYLOAD);

        // The write does fail mid-stream here, so this is the case where the refusal signal would
        // otherwise be attached to a timeout and sent operators after the daemon's stream limit.
        expect(result.streamRefused).toBeFalsy();
        expect(sockets).toHaveLength(1);
        expect(sockets[0].destroyed).toBe(true);
      } finally {
        restore();
      }
    }, 15_000);
    it('bounds the availability probe by the same deadline', async () => {
      const port = await start({ trickleIntervalMs: TRICKLE_MS });

      const startedAt = Date.now();
      await expect(clientFor(port, DEADLINE_MS).ping()).resolves.toBe(false);

      expect(Date.now() - startedAt).toBeLessThan(DEADLINE_MS * 4);
    }, 15_000);
  });

  describe('INSTREAM framing', () => {
    const readFrames = (request: Buffer) => {
      const command = request.subarray(0, 'zINSTREAM\0'.length).toString('ascii');
      const frames: Buffer[] = [];
      let offset = 'zINSTREAM\0'.length;

      while (offset + 4 <= request.length) {
        const length = request.readUInt32BE(offset);
        offset += 4;
        if (length === 0) {
          return { command, frames, terminated: true };
        }
        frames.push(request.subarray(offset, offset + length));
        offset += length;
      }

      return { command, frames, terminated: false };
    };

    it('sends the command and the terminator only for an empty payload', async () => {
      const port = await start({ reply: 'stream: OK\0' });
      const result = await clientFor(port).scan(Buffer.alloc(0));

      expect(result.verdict).toBe(ScanVerdict.Clean);

      const { command, frames, terminated } = readFrames(server.firstRequest());
      expect(command).toBe('zINSTREAM\0');
      expect(frames).toHaveLength(0);
      expect(terminated).toBe(true);
    });

    it('sends a payload landing exactly on a chunk boundary byte-identically', async () => {
      const payload = Buffer.alloc(INSTREAM_CHUNK_SIZE, 0x41);
      const port = await start({ reply: 'stream: OK\0' });
      await clientFor(port).scan(payload);

      const { frames, terminated } = readFrames(server.firstRequest());
      expect(frames).toHaveLength(1);
      expect(Buffer.concat(frames).equals(payload)).toBe(true);
      expect(terminated).toBe(true);
    });

    it('sends a multi-chunk payload byte-identically with the zero-length terminator', async () => {
      const payload = Buffer.alloc(INSTREAM_CHUNK_SIZE * 2 + 123);
      for (let index = 0; index < payload.length; index++) {
        payload[index] = index % 251;
      }

      const port = await start({ reply: 'stream: OK\0' });
      await clientFor(port).scan(payload);

      const { frames, terminated } = readFrames(server.firstRequest());
      expect(frames).toHaveLength(3);
      expect(frames.every((frame) => frame.length <= INSTREAM_CHUNK_SIZE)).toBe(true);
      expect(Buffer.concat(frames).equals(payload)).toBe(true);
      expect(terminated).toBe(true);
    });
  });

  /**
   * A daemon that refuses a stream stops reading it, and the reset that follows usually costs the
   * reply as well. The refusal has to survive that, because it is the only evidence that the
   * daemon's stream limit is below the application's upload limit.
   */
  describe('a daemon that stops reading mid-stream', () => {
    // Must exceed what the loopback socket buffers hold on any platform. On Linux they take
    // several MB, and a write that fits completes at once without yielding to the event loop, so
    // the stub, which shares that loop, would read nothing before a smaller payload was fully sent.
    const payload = Buffer.alloc(32 * 1024 * 1024, 0x41);

    it('reports the refusal when the reply is lost with the connection', async () => {
      const port = await start({ reply: '', replyAfterBytes: INSTREAM_CHUNK_SIZE, resetAfterReply: true });

      const result = await clientFor(port).scan(payload);

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.streamRefused).toBe(true);
    });

    it('still reports the refusal when the reply does arrive', async () => {
      const port = await start({
        reply: 'INSTREAM size limit exceeded. ERROR\0',
        replyAfterBytes: INSTREAM_CHUNK_SIZE,
        resetAfterReply: true,
      });

      const result = await clientFor(port).scan(payload);

      expect(result.verdict).toBe(ScanVerdict.Failure);
      const refusalIsVisible = result.streamRefused === true || /size limit exceeded/.test(result.rawReply ?? '');
      expect(refusalIsVisible).toBe(true);
    });

    it('does not report a refusal when the daemon was never reachable', async () => {
      const port = await findClosedPort();

      const result = await clientFor(port).scan(payload);

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.streamRefused).toBeFalsy();
    });

    it('refuses to call a partial stream clean even when the connection drops on the next write', async () => {
      const port = await start({
        reply: 'stream: OK\0',
        replyAfterBytes: INSTREAM_CHUNK_SIZE,
        resetAfterReply: true,
      });

      const result = await clientFor(port).scan(payload);

      expect(result.verdict).not.toBe(ScanVerdict.Clean);
    });

    it('stops sending once the daemon has answered, and refuses to call a partial stream clean', async () => {
      const port = await start({ reply: 'stream: OK\0', replyAfterBytes: INSTREAM_CHUNK_SIZE });

      const result = await clientFor(port).scan(payload);

      expect(result.verdict).toBe(ScanVerdict.Failure);
      expect(result.failureReason).toBe('daemon answered clean before the whole stream was sent');
      expect(server.firstRequest().length).toBeLessThan(payload.length);
    });
  });

  describe('ping', () => {
    it('reports available on PONG', async () => {
      const port = await start({ reply: 'PONG\0' });
      await expect(clientFor(port).ping()).resolves.toBe(true);
      expect(server.firstRequest().toString('ascii')).toBe('zPING\0');
    });

    it('reports unavailable on an unexpected reply', async () => {
      const port = await start({ reply: 'PANG\0' });
      await expect(clientFor(port).ping()).resolves.toBe(false);
    });

    it('reports unavailable on a truncated reply without throwing', async () => {
      const port = await start({ reply: 'PON' });
      await expect(clientFor(port).ping()).resolves.toBe(false);
    });

    it('reports unavailable when the connection is refused without throwing', async () => {
      const port = await findClosedPort();
      await expect(clientFor(port).ping()).resolves.toBe(false);
    });
  });
});
