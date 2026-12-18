// Fixed before the controller decorators below are evaluated, because multer options are built
// at decoration time rather than from the DI container.
process.env.UPLOAD_MAX_FILE_SIZE = '100000';

import { Controller, INestApplication, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as minio from 'minio';
import * as request from 'supertest';
import { PayloadTooLargeExceptionFilter } from 'src/exceptions/upload/payload-too-large-exception.filter';
import { ValidationExceptionFilter } from 'src/exceptions/validation/validation-exception.filter';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { buildAntivirusConfig } from 'src/modules/antivirus/antivirus.config';
import { ANTIVIRUS_CONFIG } from 'src/modules/antivirus/antivirus.constants';
import { StubClamdServer } from 'src/modules/antivirus/__tests__/stub-clamd.server';
import { PublicStorageService } from 'src/modules/storage/public-storage.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { UploadError } from 'src/shared/enums/upload-error.enum';
import { UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { createMulterOptions } from 'src/shared/utils/multer-options.util';
import { IRequestUser } from 'src/shared/types/request-user.interface';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const user = { userId: 'userId', miiLocation: 'UKL' } as unknown as IRequestUser;

@Controller('uploads')
class UploadTestController {
  constructor(
    private readonly storageService: StorageService,
    private readonly publicStorageService: PublicStorageService,
  ) {}

  @Post('private')
  @UseInterceptors(FileInterceptor('file', createMulterOptions(UseCaseUpload.ReportUpload)))
  async uploadPrivate(@UploadedFile() file: Express.Multer.File) {
    await this.storageService.uploadFile('private-blob', file, user, UseCaseUpload.ReportUpload);
    return { success: true };
  }

  @Post('public')
  @UseInterceptors(FileInterceptor('file', createMulterOptions(UseCaseUpload.ReportUpload)))
  async uploadPublic(@UploadedFile() file: Express.Multer.File) {
    await this.publicStorageService.uploadFile('public-blob', file, UseCaseUpload.ReportUpload);
    return { success: true };
  }

  // A purpose from the other group, to show that the gate reads the group and not the destination. The wave
  // file is a Phase 1 configuration upload whose type check only observes, so the scan decides alone.
  @Post('configuration')
  @UseInterceptors(FileInterceptor('file', createMulterOptions(ConfigUpload.DataDictionaryWaveFile)))
  async uploadConfiguration(@UploadedFile() file: Express.Multer.File) {
    await this.storageService.uploadFile('configuration-blob', file, user, ConfigUpload.DataDictionaryWaveFile);
    return { success: true };
  }
}

const S3_CONFIG: Record<string, string> = {
  S3_ENDPOINT: 'minio',
  S3_PORT: '9000',
  S3_USE_SSL: 'false',
  S3_BUCKET: 'private-bucket',
  S3_PUBLIC_BUCKET: 'public-bucket',
  S3_ACCESSKEY: 'key',
  S3_SECRETKEY: 'secret',
  S3_PUBLIC_ENDPOINT: 'minio',
  S3_PUBLIC_PORT: '9000',
  S3_PUBLIC_USE_SSL: 'false',
  S3_PUBLIC_BUCKET_NAME: 'public-bucket',
  S3_PUBLIC_ACCESSKEY: 'key',
  S3_PUBLIC_SECRETKEY: 'secret',
};

describe('upload scan gate (end to end)', () => {
  let app: INestApplication;
  let daemon: StubClamdServer | undefined;
  const putObject = jest.fn().mockResolvedValue({});

  const startDaemon = async (reply: string) => {
    daemon = new StubClamdServer({ reply });
    return daemon.start();
  };

  const createApp = async (avConfig: Record<string, string>) => {
    const client = { putObject, statObject: jest.fn(), getObject: jest.fn() };
    jest.spyOn(minio, 'Client').mockReturnValue(client as unknown as minio.Client);

    const configService = { get: (key: string) => ({ ...S3_CONFIG, ...avConfig })[key] };

    const moduleRef = await Test.createTestingModule({
      controllers: [UploadTestController],
      providers: [
        { provide: ConfigService, useValue: configService },
        { provide: ANTIVIRUS_CONFIG, inject: [ConfigService], useFactory: buildAntivirusConfig },
        AntivirusService,
        StorageService,
        PublicStorageService,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ValidationExceptionFilter(), new PayloadTooLargeExceptionFilter());
    await app.init();
    return app;
  };

  // An image, because the report-upload purpose of the proposal routes accepts only images and the route
  // interceptor applies that list before any handler runs; JSON for the wave-file purpose of the other route.
  const upload = (route: 'private' | 'public' | 'configuration', content: Buffer | string, filename?: string) =>
    request(app.getHttpServer())
      .post(`/uploads/${route}`)
      .attach('file', Buffer.isBuffer(content) ? content : Buffer.from(content), {
        filename: filename ?? (route === 'configuration' ? 'panel.json' : 'report.png'),
        contentType: route === 'configuration' ? 'application/json' : 'image/png',
      });

  beforeEach(() => {
    jest.clearAllMocks();
    putObject.mockResolvedValue({});
  });

  afterEach(async () => {
    await app?.close();
    await daemon?.stop();
    daemon = undefined;
    jest.restoreAllMocks();
  });

  describe('with scanning disabled', () => {
    it.each(['private', 'public', 'configuration'] as const)(
      'stores a %s file and never contacts the scanner',
      async (route) => {
        await createApp({ AV_ENABLED: 'false', AV_PORT: '1' });

        await upload(route, 'harmless content').expect(201);

        expect(putObject).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('with a clean verdict', () => {
    it('stores the file and answers 201', async () => {
      const port = await startDaemon('stream: OK\0');
      await createApp({ AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) });

      await upload('private', 'harmless content').expect(201);

      expect(putObject).toHaveBeenCalledTimes(1);
    });

    it('scans and stores a zero-byte file', async () => {
      const port = await startDaemon('stream: OK\0');
      await createApp({ AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) });

      await upload('private', Buffer.alloc(0), 'empty.png').expect(201);

      expect(putObject).toHaveBeenCalledTimes(1);
      expect(daemon.firstRequest().length).toBeGreaterThan(0);
    });
  });

  describe('with an infected verdict', () => {
    it('answers 422 with the VirusDetected code and stores nothing', async () => {
      const port = await startDaemon('stream: Eicar-Test-Signature FOUND\0');
      await createApp({ AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) });

      const response = await upload('private', EICAR).expect(422);

      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(response.body.errors[0].code).toBe(UploadError.VirusDetected);
      expect(putObject).not.toHaveBeenCalled();
    });

    it('never leaks the signature name to the client', async () => {
      const port = await startDaemon('stream: Eicar-Test-Signature FOUND\0');
      await createApp({ AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) });

      const response = await upload('private', EICAR).expect(422);

      expect(JSON.stringify(response.body)).not.toContain('Eicar-Test-Signature');
      expect(JSON.stringify(response.body)).not.toContain('127.0.0.1');
    });

    it.each(['private', 'public', 'configuration'] as const)(
      'still answers 422 and stores nothing on the %s route with both groups failing open',
      async (route) => {
        const port = await startDaemon('stream: Eicar-Test-Signature FOUND\0');
        await createApp({
          AV_ENABLED: 'true',
          AV_HOST: '127.0.0.1',
          AV_PORT: String(port),
          AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'true',
          AV_FAIL_OPEN_CONFIGURATION_UPLOADS: 'true',
        });

        const response = await upload(route, EICAR).expect(422);

        expect(response.body.errors[0].code).toBe(UploadError.VirusDetected);
        expect(putObject).not.toHaveBeenCalled();
      },
    );
  });

  describe('when the scan cannot be performed', () => {
    const unreachable = (extra: Record<string, string> = {}) => ({
      AV_ENABLED: 'true',
      AV_HOST: '127.0.0.1',
      AV_PORT: '1',
      AV_TIMEOUT_MS: '500',
      ...extra,
    });

    it('answers 503 and stores nothing once the proposal uploads are restricted', async () => {
      await createApp(unreachable({ AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'false' }));

      const response = await upload('private', 'harmless content').expect(503);

      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(response.body.errors[0].code).toBe(UploadError.VirusScannerUnavailable);
      expect(response.body.errors[0].message).toBe('Antivirus scan service unavailable');
      expect(putObject).not.toHaveBeenCalled();
    });

    /**
     * A reply the client cannot read as a clean verdict is a scanner failure, never a clean one.
     * Run with the proposal uploads restricted, so the distinction is visible as a refusal.
     */
    it('answers 503 for a daemon ERROR reply rather than treating it as clean', async () => {
      const port = await startDaemon('INSTREAM size limit exceeded. ERROR\0');
      await createApp({
        AV_ENABLED: 'true',
        AV_HOST: '127.0.0.1',
        AV_PORT: String(port),
        AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'false',
      });

      await upload('private', 'harmless content').expect(503);

      expect(putObject).not.toHaveBeenCalled();
    });

    it('answers 503 for a reply that is not exactly "stream: OK"', async () => {
      const port = await startDaemon('stream: OK\n\0');
      await createApp({
        AV_ENABLED: 'true',
        AV_HOST: '127.0.0.1',
        AV_PORT: String(port),
        AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'false',
      });

      await upload('private', 'harmless content').expect(503);

      expect(putObject).not.toHaveBeenCalled();
    });

    it('does not treat an unreadable reply as clean when the group fails open either', async () => {
      const port = await startDaemon('INSTREAM size limit exceeded. ERROR\0');
      await createApp({ AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) });

      await upload('private', 'harmless content').expect(201);

      expect(putObject.mock.calls[0][4]).toEqual(expect.objectContaining({ unscanned: 'true' }));
    });

    it('stores a proposal upload and marks it as not scanned, under the shipped defaults', async () => {
      await createApp(unreachable());

      await upload('private', 'harmless content').expect(201);

      expect(putObject).toHaveBeenCalledTimes(1);
      expect(putObject.mock.calls[0][4]).toEqual(expect.objectContaining({ unscanned: 'true' }));
    });

    it('completes the copy into the public bucket for a proposal upload as well', async () => {
      await createApp(unreachable());

      await upload('public', 'harmless content').expect(201);

      expect(putObject).toHaveBeenCalledTimes(1);
      expect(putObject.mock.calls[0][4]).toEqual(expect.objectContaining({ unscanned: 'true' }));
    });

    it('refuses a configuration upload with 503 and stores nothing', async () => {
      await createApp(unreachable());

      const response = await upload('configuration', 'harmless content').expect(503);

      expect(response.body.errors[0].code).toBe(UploadError.VirusScannerUnavailable);
      expect(putObject).not.toHaveBeenCalled();
    });
  });

  describe('size limits', () => {
    it('answers 413 from the scan gate without contacting the scanner', async () => {
      const port = await startDaemon('stream: OK\0');
      await createApp({
        AV_ENABLED: 'true',
        AV_HOST: '127.0.0.1',
        AV_PORT: String(port),
        UPLOAD_MAX_FILE_SIZE: '10',
      });

      const response = await upload('private', 'x'.repeat(50)).expect(413);

      expect(response.body.errors[0].code).toBe(UploadError.FileTooLarge);
      expect(putObject).not.toHaveBeenCalled();
      // Only the startup PING reached the daemon; no content was submitted for scanning.
      expect(daemon.received.some((bytes) => bytes.includes('zINSTREAM'))).toBe(false);
    });

    it('answers 413 from the body parser for a request over the multer limit', async () => {
      const port = await startDaemon('stream: OK\0');
      await createApp({ AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) });

      const response = await upload('private', Buffer.alloc(150_000, 0x41)).expect(413);

      expect(response.body.errors[0].code).toBe(UploadError.FileTooLarge);
      expect(putObject).not.toHaveBeenCalled();
    });

    it('enforces the limit even when scanning is disabled', async () => {
      await createApp({ AV_ENABLED: 'false', UPLOAD_MAX_FILE_SIZE: '10' });

      await upload('private', 'x'.repeat(50)).expect(413);

      expect(putObject).not.toHaveBeenCalled();
    });
  });

  describe('configuration', () => {
    it('refuses to start on an unparseable value, naming the variable', async () => {
      await expect(createApp({ AV_ENABLED: 'yes' })).rejects.toThrow(/AV_ENABLED/);
    });
  });
});
