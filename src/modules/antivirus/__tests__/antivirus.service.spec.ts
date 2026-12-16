import { Logger } from '@nestjs/common';
import {
  FileTooLargeException,
  InternalUploadErrorException,
  VirusDetectedException,
  VirusScannerUnavailableException,
} from 'src/exceptions/upload/upload.exception';
import { MAX_UPLOAD_BYTES } from 'src/shared/constants/upload-types';
import { UploadError } from 'src/shared/enums/upload-error.enum';
import { AntivirusConfig } from '../antivirus.config';
import { SCANNER_UNAVAILABLE_MESSAGE } from '../antivirus.constants';
import { AntivirusService } from '../antivirus.service';
import { ScanVerdict } from '../clamav.client';
import { ApplicationUpload, ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import {
  antivirus_daemon_size_limit_total,
  antivirus_scan_outcomes_total,
  antivirus_unscanned_acceptances_total,
} from '../antivirus.metrics';
import { StubClamdServer, findClosedPort } from './stub-clamd.server';

const config = (overrides: Partial<AntivirusConfig> = {}): AntivirusConfig => ({
  enabled: true,
  host: '127.0.0.1',
  port: 3310,
  timeoutMs: 500,
  uploadMaxFileSize: MAX_UPLOAD_BYTES,
  failOpenProposalUploads: false,
  failOpenConfigurationUploads: false,
  ...overrides,
});

const fileOf = (content: string, size?: number) => ({
  buffer: Buffer.from(content),
  size: size ?? Buffer.byteLength(content),
  originalname: 'report.pdf',
});

const withClient = (service: AntivirusService, scan: jest.Mock, ping?: jest.Mock) => {
  Object.defineProperty(service, 'client', {
    value: { scan, ping: ping ?? jest.fn().mockResolvedValue(true) },
    configurable: true,
  });
  return service;
};

const counterValue = async (): Promise<number> => {
  const metric = await antivirus_unscanned_acceptances_total.get();
  return metric.values[0]?.value ?? 0;
};

const outcomeCount = async (outcome: string): Promise<number> => {
  const metric = await antivirus_scan_outcomes_total.get();
  return metric.values.find((value) => value.labels.outcome === outcome)?.value ?? 0;
};

const sizeLimitCount = async (): Promise<number> =>
  (await antivirus_daemon_size_limit_total.get()).values[0]?.value ?? 0;

describe('AntivirusService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('scanning disabled', () => {
    it('accepts a file without contacting the scanner', async () => {
      const scan = jest.fn();
      const service = withClient(new AntivirusService(config({ enabled: false })), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: false });
      expect(scan).not.toHaveBeenCalled();
    });

    it('still enforces the size limit without contacting the scanner', async () => {
      const scan = jest.fn();
      const service = withClient(new AntivirusService(config({ enabled: false, uploadMaxFileSize: 10 })), scan);

      await expect(service.assertFileIsAcceptable(fileOf('x'.repeat(11)))).rejects.toBeInstanceOf(
        FileTooLargeException,
      );
      expect(scan).not.toHaveBeenCalled();
    });

    it('reports itself disabled in the health fields', () => {
      const service = new AntivirusService(config({ enabled: false }));
      expect(service.isEnabled()).toBe(false);
    });
  });

  describe('outcomes', () => {
    it('accepts a clean verdict', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Clean });
      const service = withClient(new AntivirusService(config()), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: true });
      expect(scan).toHaveBeenCalledTimes(1);
    });

    it('scans a zero-byte file and accepts it when clean', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Clean });
      const service = withClient(new AntivirusService(config()), scan);

      await service.assertFileIsAcceptable({ buffer: Buffer.alloc(0), size: 0, originalname: 'empty.txt' });

      expect(scan).toHaveBeenCalledTimes(1);
      expect(scan.mock.calls[0][0].length).toBe(0);
    });

    it('rejects an infected file with 422 and the VirusDetected code', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Infected, signature: 'Eicar-Test-Signature' });
      const service = withClient(new AntivirusService(config()), scan);

      const error = await service.assertFileIsAcceptable(fileOf('eicar')).catch((e) => e);

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(error.getStatus()).toBe(422);
      expect(error.getResponse().errors[0].code).toBe(UploadError.VirusDetected);
    });

    it('rejects a null scan result fail-closed', async () => {
      const scan = jest.fn().mockResolvedValue(null);
      const service = withClient(new AntivirusService(config()), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(VirusDetectedException);
    });

    it('records a null scan result as an unknown outcome rather than a detection', async () => {
      const scan = jest.fn().mockResolvedValue(null);
      const service = withClient(new AntivirusService(config()), scan);
      const unknownBefore = await outcomeCount('unknown_result');
      const infectedBefore = await outcomeCount('infected');

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(VirusDetectedException);

      expect(await outcomeCount('unknown_result')).toBe(unknownBefore + 1);
      expect(await outcomeCount('infected')).toBe(infectedBefore);
      expect(Logger.prototype.warn).not.toHaveBeenCalledWith(expect.stringContaining('Virus detected'));
    });

    it('returns 503 with the fixed message when the scan could not be performed and fail-closed', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Failure, failureReason: 'connection failed' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: false })), scan);

      const error = await service.assertFileIsAcceptable(fileOf('content')).catch((e) => e);

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(error.getStatus()).toBe(503);
      expect(error.getResponse().errors[0].code).toBe(UploadError.VirusScannerUnavailable);
      expect(error.getResponse().errors[0].message).toBe(SCANNER_UNAVAILABLE_MESSAGE);
    });

    it('accepts unscanned, says so and counts it when the scan could not be performed and fail-open', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Failure, failureReason: 'connection failed' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: true })), scan);
      const before = await counterValue();

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: false });

      expect(await counterValue()).toBe(before + 1);
      expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('UNSCANNED'));
    });

    it('rejects an oversized file before any scan', async () => {
      const scan = jest.fn();
      const service = withClient(new AntivirusService(config({ uploadMaxFileSize: 100 })), scan);

      const error = await service.assertFileIsAcceptable(fileOf('x'.repeat(101))).catch((e) => e);

      expect(error).toBeInstanceOf(FileTooLargeException);
      expect(error.getStatus()).toBe(413);
      expect(error.getResponse().errors[0].code).toBe(UploadError.FileTooLarge);
      expect(scan).not.toHaveBeenCalled();
    });

    it('returns 500 rather than 503 when the content cannot be read, without scanning', async () => {
      const scan = jest.fn();
      const service = withClient(new AntivirusService(config()), scan);

      const error = await service
        .assertFileIsAcceptable({ buffer: undefined, size: 10, originalname: 'broken.pdf' } as never)
        .catch((e) => e);

      expect(error).toBeInstanceOf(InternalUploadErrorException);
      expect(error.getStatus()).toBe(500);
      expect(scan).not.toHaveBeenCalled();
    });

    it('treats a thrown client error as a scanner failure, never as clean', async () => {
      const scan = jest.fn().mockRejectedValue(new Error('socket exploded'));
      const service = withClient(new AntivirusService(config()), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(
        VirusScannerUnavailableException,
      );
    });

    it('treats a verdict that is neither clean nor infected as a scanner failure', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: 'QUARANTINED' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: false })), scan);

      const error = await service.assertFileIsAcceptable(fileOf('content')).catch((e) => e);

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('unexpected scan verdict'));
    });

    it('routes an unexpected verdict through fail-open handling rather than counting it clean', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: 'QUARANTINED' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: true })), scan);
      const before = await counterValue();

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: false });

      expect(await counterValue()).toBe(before + 1);
    });
  });

  /**
   * Exercised against a real socket rather than a mocked client, because the deadline is a
   * property of the exchange: a mock cannot trickle bytes past an idle timeout.
   */
  describe('scan deadline', () => {
    let daemon: StubClamdServer | undefined;

    afterEach(async () => {
      await daemon?.stop();
      daemon = undefined;
    });

    const againstTricklingDaemon = async (overrides: Partial<AntivirusConfig> = {}) => {
      daemon = new StubClamdServer({ trickleIntervalMs: 40 });
      const port = await daemon.start();
      return new AntivirusService(config({ host: '127.0.0.1', port, timeoutMs: 400, ...overrides }));
    };

    it('rejects with 503 when the scan exceeds the deadline and fail-closed', async () => {
      const service = await againstTricklingDaemon();

      const error = await service.assertFileIsAcceptable(fileOf('content')).catch((e) => e);

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(error.getStatus()).toBe(503);
    }, 15_000);

    it('keeps a proposal upload when the scan exceeds the deadline', async () => {
      const service = await againstTricklingDaemon({ failOpenProposalUploads: true });
      const before = await counterValue();

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: false });

      expect(await counterValue()).toBe(before + 1);
    }, 15_000);

    it('never treats a deadline expiry as a clean verdict', async () => {
      const service = await againstTricklingDaemon();
      const cleanBefore = await outcomeCount('clean');

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(
        VirusScannerUnavailableException,
      );

      expect(await outcomeCount('clean')).toBe(cleanBefore);
    }, 15_000);

    it('does not count a deadline expiry against the daemon stream limit', async () => {
      const service = await againstTricklingDaemon();
      const before = await sizeLimitCount();

      await service.assertFileIsAcceptable(fileOf('content')).catch(() => undefined);

      expect(await sizeLimitCount()).toBe(before);
    }, 15_000);
  });

  /**
   * One rule decides an outage, and it is the group of the upload's purpose. Nothing else may
   * influence it, so an upload can never meet two gates that disagree about the same outage.
   */
  describe('the outage rule, per group of uploads', () => {
    const unreachable = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Failure, failureReason: 'timeout' });

    const serviceWith = (overrides: Partial<AntivirusConfig>) =>
      withClient(new AntivirusService(config(overrides)), unreachable);

    const defaults = { failOpenProposalUploads: true, failOpenConfigurationUploads: false };

    it.each([
      ['a direct proposal upload', DirectUpload.GeneralAppendix],
      ['a use-case upload', UseCaseUpload.ContractDraft],
      ['a report attachment', UseCaseUpload.ReportUpload],
      // A path from before Phase 1, so it stays open like the proposal uploads (S8, decision 11).
      ['the banner logo', ConfigUpload.AlertBannerLogo],
    ])('keeps %s and records it as not scanned', async (_label, purpose) => {
      const service = serviceWith(defaults);

      await expect(service.assertFileIsAcceptable(fileOf('content'), { purpose })).resolves.toEqual({
        scanned: false,
      });
    });

    it.each([
      ConfigUpload.DataDictionaryWaveFile,
      ConfigUpload.VariableTemplate,
      ApplicationUpload.VariableSelectionFile,
    ])('refuses %s, a Phase 1 path', async (purpose) => {
      const service = serviceWith(defaults);

      await expect(service.assertFileIsAcceptable(fileOf('content'), { purpose })).rejects.toBeInstanceOf(
        VirusScannerUnavailableException,
      );
    });

    it('treats bytes promoted between buckets, which carry no purpose, as a proposal upload', async () => {
      const service = serviceWith(defaults);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: false });
    });

    it('refuses a proposal upload once the client restricts that group', async () => {
      const service = serviceWith({ failOpenProposalUploads: false, failOpenConfigurationUploads: false });

      await expect(
        service.assertFileIsAcceptable(fileOf('content'), { purpose: UseCaseUpload.ReportUpload }),
      ).rejects.toBeInstanceOf(VirusScannerUnavailableException);
    });

    it('refuses an infected file on every path in every configuration', async () => {
      const infected = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Infected, signature: 'sig' });
      const service = withClient(
        new AntivirusService(config({ failOpenProposalUploads: true, failOpenConfigurationUploads: true })),
        infected,
      );

      for (const purpose of [UseCaseUpload.ReportUpload, ConfigUpload.AlertBannerLogo, undefined]) {
        await expect(service.assertFileIsAcceptable(fileOf('eicar'), { purpose })).rejects.toBeInstanceOf(
          VirusDetectedException,
        );
      }
    });
  });

  describe('fail-open containment', () => {
    it.each([true, false])('rejects confirmed malware with the group failing open: %p', async (failOpen) => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Infected, signature: 'Eicar-Test-Signature' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: failOpen })), scan);

      await expect(service.assertFileIsAcceptable(fileOf('eicar'))).rejects.toBeInstanceOf(VirusDetectedException);
    });

    it('refuses a configuration upload while the proposal uploads fail open', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Failure, failureReason: 'timeout' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: true })), scan);

      await expect(
        service.assertFileIsAcceptable(fileOf('content'), { purpose: ConfigUpload.VariableTemplate }),
      ).rejects.toBeInstanceOf(VirusScannerUnavailableException);
    });

    it('never counts an unscanned acceptance for an infected file under fail-open', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Infected, signature: 'sig' });
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: true })), scan);
      const before = await counterValue();

      await service.assertFileIsAcceptable(fileOf('eicar')).catch(() => undefined);

      expect(await counterValue()).toBe(before);
    });
  });

  /**
   * The application cannot read the daemon's StreamMaxLength, so this counter is the only signal
   * that it is not above UPLOAD_MAX_FILE_SIZE. It has to fire for both shapes of the refusal.
   */
  describe('daemon stream-limit detection', () => {
    it('counts a refusal reported in the daemon reply', async () => {
      const before = await sizeLimitCount();
      const scan = jest.fn().mockResolvedValue({
        verdict: ScanVerdict.Failure,
        failureReason: 'unrecognised daemon reply',
        rawReply: 'INSTREAM size limit exceeded. ERROR',
      });
      const service = withClient(new AntivirusService(config()), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(
        VirusScannerUnavailableException,
      );
      expect(await sizeLimitCount()).toBe(before + 1);
    });

    it('counts a refusal whose reply was lost with the connection', async () => {
      const before = await sizeLimitCount();
      const scan = jest.fn().mockResolvedValue({
        verdict: ScanVerdict.Failure,
        failureReason: 'socket error: write ECONNABORTED',
        rawReply: '',
        streamRefused: true,
      });
      const service = withClient(new AntivirusService(config()), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(
        VirusScannerUnavailableException,
      );
      expect(await sizeLimitCount()).toBe(before + 1);
    });

    it('does not count an unreachable scanner', async () => {
      const before = await sizeLimitCount();
      const scan = jest.fn().mockResolvedValue({
        verdict: ScanVerdict.Failure,
        failureReason: 'connection failed: connect ECONNREFUSED',
      });
      const service = withClient(new AntivirusService(config()), scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).rejects.toBeInstanceOf(
        VirusScannerUnavailableException,
      );
      expect(await sizeLimitCount()).toBe(before);
    });
  });

  describe('response containment', () => {
    it('keeps the signature, the raw reply and the scanner host out of every response body', async () => {
      const scan = jest
        .fn()
        .mockResolvedValueOnce({ verdict: ScanVerdict.Infected, signature: 'Eicar-Test-Signature' })
        .mockResolvedValueOnce({
          verdict: ScanVerdict.Failure,
          failureReason: 'connection failed',
          rawReply: 'INSTREAM size limit exceeded. ERROR',
        });
      const service = withClient(new AntivirusService(config({ host: 'clamav.internal' })), scan);

      const detected = await service.assertFileIsAcceptable(fileOf('eicar')).catch((e) => e);
      const unavailable = await service.assertFileIsAcceptable(fileOf('content')).catch((e) => e);

      const bodies = JSON.stringify([detected.getResponse(), unavailable.getResponse()]);
      expect(bodies).not.toContain('Eicar-Test-Signature');
      expect(bodies).not.toContain('INSTREAM');
      expect(bodies).not.toContain('clamav.internal');
      expect(bodies).not.toContain('3310');
    });
  });

  describe('multi-file gate', () => {
    it('rejects the whole set when one file is infected and scans no file after it', async () => {
      const scan = jest
        .fn()
        .mockResolvedValueOnce({ verdict: ScanVerdict.Clean })
        .mockResolvedValueOnce({ verdict: ScanVerdict.Infected, signature: 'sig' })
        .mockResolvedValueOnce({ verdict: ScanVerdict.Clean });
      const service = withClient(new AntivirusService(config()), scan);

      await expect(
        service.assertFilesAreAcceptable([fileOf('one'), fileOf('two'), fileOf('three')]),
      ).rejects.toBeInstanceOf(VirusDetectedException);

      expect(scan).toHaveBeenCalledTimes(2);
    });
  });

  describe('startup', () => {
    it('logs the resolved configuration and the active policy', async () => {
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: false })), jest.fn());

      await service.onApplicationBootstrap();

      expect(Logger.prototype.log).toHaveBeenCalledWith(expect.stringContaining('AV_HOST=127.0.0.1'));
      expect(Logger.prototype.log).toHaveBeenCalledWith(expect.stringContaining('AV_PORT=3310'));
      expect(Logger.prototype.log).toHaveBeenCalledWith(expect.stringContaining('AV_TIMEOUT_MS=500'));
      expect(Logger.prototype.log).toHaveBeenCalledWith(expect.stringContaining('UPLOAD_MAX_FILE_SIZE='));
      expect(Logger.prototype.log).toHaveBeenCalledWith(
        'Antivirus policy: PROPOSAL_UPLOADS=FAIL_CLOSED CONFIGURATION_UPLOADS=FAIL_CLOSED',
      );
    });

    it('names the policy of each group separately', async () => {
      const service = withClient(new AntivirusService(config({ failOpenProposalUploads: true })), jest.fn());

      await service.onApplicationBootstrap();

      expect(Logger.prototype.log).toHaveBeenCalledWith(
        'Antivirus policy: PROPOSAL_UPLOADS=FAIL_OPEN CONFIGURATION_UPLOADS=FAIL_CLOSED',
      );
    });

    it('logs a single line when scanning is disabled', async () => {
      const service = new AntivirusService(config({ enabled: false }));

      await service.onApplicationBootstrap();

      expect(Logger.prototype.log).toHaveBeenCalledWith(expect.stringContaining('DISABLED'));
    });

    it('sets readiness true on a PONG', async () => {
      const server = new StubClamdServer({ reply: 'PONG\0' });
      const port = await server.start();
      const service = new AntivirusService(config({ port }));

      await service.onApplicationBootstrap();

      expect(service.isReady()).toBe(true);
      await server.stop();
    });

    it('starts anyway with readiness false when the probe fails', async () => {
      const port = await findClosedPort();
      const service = new AntivirusService(config({ port }));

      await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
      expect(service.isReady()).toBe(false);
    });

    it('scans an upload for real while readiness is false', async () => {
      const port = await findClosedPort();
      const service = new AntivirusService(config({ port }));
      await service.onApplicationBootstrap();
      expect(service.isReady()).toBe(false);

      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Clean });
      withClient(service, scan);

      await expect(service.assertFileIsAcceptable(fileOf('content'))).resolves.toEqual({ scanned: true });
      expect(scan).toHaveBeenCalledTimes(1);
    });
  });

  describe('safe logging', () => {
    it('never logs any slice of the file buffer', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Clean });
      const service = withClient(new AntivirusService(config()), scan);
      const secret = 'TOPSECRETFILECONTENT';

      await service.assertFileIsAcceptable({
        buffer: Buffer.from(secret),
        size: secret.length,
        originalname: 'notes.txt',
      });

      const logged = (Logger.prototype.log as jest.Mock).mock.calls.flat().join('\n');
      expect(logged).not.toContain(secret);
    });

    it('collapses a filename carrying CR or LF into a single log record', async () => {
      const scan = jest.fn().mockResolvedValue({ verdict: ScanVerdict.Infected, signature: 'sig' });
      const service = withClient(new AntivirusService(config()), scan);

      await service
        .assertFileIsAcceptable({
          buffer: Buffer.from('eicar'),
          size: 5,
          originalname: 'evil.pdf\r\nWARN forged log line',
        })
        .catch(() => undefined);

      const warning = (Logger.prototype.warn as jest.Mock).mock.calls.flat().join('');
      expect(warning).not.toContain('\n');
      expect(warning).not.toContain('\r');
      expect(warning).toContain('evil.pdf');
    });

    it('bounds and escapes the daemon reply it preserves for diagnosis', async () => {
      const scan = jest.fn().mockResolvedValue({
        verdict: ScanVerdict.Failure,
        failureReason: 'unrecognised daemon reply',
        rawReply: `${'x'.repeat(5000)}\nsecond line`,
      });
      const service = withClient(new AntivirusService(config()), scan);

      await service.assertFileIsAcceptable(fileOf('content')).catch(() => undefined);

      const logged = (Logger.prototype.error as jest.Mock).mock.calls.flat().join('');
      expect(logged).not.toContain('\n');
      expect(logged.length).toBeLessThan(2000);
    });
  });
});
