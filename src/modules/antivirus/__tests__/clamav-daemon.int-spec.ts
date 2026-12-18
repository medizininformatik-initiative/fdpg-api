import { Logger } from '@nestjs/common';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { VirusDetectedException, VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';
import { getError } from 'test/get-error';
import { AntivirusService } from '../antivirus.service';
import { AntivirusConfig } from '../antivirus.config';
import { antivirus_daemon_size_limit_total } from '../antivirus.metrics';

/**
 * The only test that talks to a real ClamAV daemon. Everything else in this module runs against a
 * stub, which proves the client's framing but cannot confirm what the daemon actually answers.
 *
 * The image is pinned to the exact patch version the Compose stacks run. The daemon is started
 * with a deliberately small StreamMaxLength so an oversize scan can be exercised without moving
 * 64 MB through it, which also exercises the image's CLAMD_CONF_* mechanism.
 */
const IMAGE = 'clamav/clamav:1.4.6';
const STREAM_MAX_LENGTH = '1M';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const fileOf = (content: Buffer | string, name = 'report.pdf') => {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return { buffer, size: buffer.length, originalname: name };
};

describe('ClamAV daemon (real scanner)', () => {
  let container: StartedTestContainer;
  let service: AntivirusService;
  let config: AntivirusConfig;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    container = await new GenericContainer(IMAGE)
      .withEnvironment({ CLAMD_CONF_StreamMaxLength: STREAM_MAX_LENGTH })
      .withExposedPorts(3310)
      .withWaitStrategy(Wait.forLogMessage('socket found, clamd started'))
      .withStartupTimeout(600_000)
      .start();

    config = {
      enabled: true,
      host: container.getHost(),
      port: container.getMappedPort(3310),
      timeoutMs: 30_000,
      // Deliberately above the daemon's stream limit, which is the misconfiguration the
      // application can only detect at scan time.
      uploadMaxFileSize: 52_428_800,
      failOpenProposalUploads: false,
      failOpenConfigurationUploads: false,
    };

    service = new AntivirusService(config);
    await service.onApplicationBootstrap();
  }, 900_000);

  afterAll(async () => {
    await container?.stop({ remove: true, removeVolumes: true });
    jest.restoreAllMocks();
  });

  it('answers the startup PING with PONG', () => {
    expect(service.isReady()).toBe(true);
  });

  it('accepts a clean file', async () => {
    await expect(service.assertFileIsAcceptable(fileOf('harmless content'))).resolves.toEqual({ scanned: true });
  });

  it('accepts a zero-byte file', async () => {
    await expect(service.assertFileIsAcceptable(fileOf(Buffer.alloc(0)))).resolves.toEqual({ scanned: true });
  });

  it('rejects the EICAR test file as infected', async () => {
    const error = (await getError(
      async () => await service.assertFileIsAcceptable(fileOf(EICAR, 'eicar.pdf')),
    )) as VirusDetectedException;

    expect(error).toBeInstanceOf(VirusDetectedException);
    expect(error.getStatus()).toBe(422);
  });

  it('never leaks the signature name to the caller', async () => {
    const error = (await getError(
      async () => await service.assertFileIsAcceptable(fileOf(EICAR, 'eicar.pdf')),
    )) as VirusDetectedException;

    expect(JSON.stringify(error.getResponse())).not.toMatch(/Eicar/i);
  });

  describe('when the file exceeds the daemon stream limit', () => {
    it('treats the refusal as a scanner failure and counts it', async () => {
      const before = await counterValue();
      const oversize = fileOf(Buffer.alloc(2 * 1024 * 1024, 0x41), 'large.pdf');

      const error = (await getError(
        async () => await service.assertFileIsAcceptable(oversize),
      )) as VirusScannerUnavailableException;

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(error.getStatus()).toBe(503);
      expect(await counterValue()).toBe(before + 1);
    });

    it('is the configured limit taking effect, not a daemon default', async () => {
      const { output } = await container.exec(['clamconf', '-n']);

      // The daemon reports the resolved value in bytes, which is what the environment variable set.
      expect(output).toMatch(/StreamMaxLength = "1048576"/);
    });
  });
});

const counterValue = async (): Promise<number> => {
  const metric = await antivirus_daemon_size_limit_total.get();
  return metric.values[0]?.value ?? 0;
};
