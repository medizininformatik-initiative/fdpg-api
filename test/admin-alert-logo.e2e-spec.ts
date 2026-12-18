import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { PayloadTooLargeExceptionFilter } from 'src/exceptions/upload/payload-too-large-exception.filter';
import { ValidationExceptionFilter } from 'src/exceptions/validation/validation-exception.filter';
import { JwtAuthGuard } from 'src/modules/auth/guards/jwt-auth.guard';
import { RoleGuard } from 'src/modules/auth/guards/role.guard';
import { AdminConfigController } from 'src/modules/admin/admin-config.controller';
import { AdminConfigService } from 'src/modules/admin/admin-config.service';
import { AlertConfig } from 'src/modules/admin/schema/alert/alert-config.schema';
import { DataPrivacyConfig } from 'src/modules/admin/schema/data-privacy/data-privacy-config.schema';
import { TermsConfig } from 'src/modules/admin/schema/terms/terms-config.schema';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { buildAntivirusConfig } from 'src/modules/antivirus/antivirus.config';
import { ANTIVIRUS_CONFIG } from 'src/modules/antivirus/antivirus.constants';
import { StubClamdServer } from 'src/modules/antivirus/__tests__/stub-clamd.server';
import { StorageService } from 'src/modules/storage/storage.service';
import { UploadError } from 'src/shared/enums/upload-error.enum';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

/**
 * The alert banner is returned to every signed-in user, so its logo is redistributed content. The
 * endpoint takes it both as an upload and, historically, as a base64 string in the request body.
 * These exercise the real HTTP boundary: status codes, the error envelope and what is persisted.
 */
describe('alert banner logo (end to end)', () => {
  let app: INestApplication;
  let daemon: StubClamdServer | undefined;
  const updateOne = jest.fn().mockResolvedValue(undefined);

  const alertConfigModel = {
    updateOne,
    findOne: jest.fn().mockResolvedValue(null),
  };

  const createApp = async (avConfig: Record<string, string>) => {
    const configService = { get: (key: string) => avConfig[key] };

    const moduleRef = await Test.createTestingModule({
      controllers: [AdminConfigController],
      providers: [
        AdminConfigService,
        { provide: ANTIVIRUS_CONFIG, useValue: buildAntivirusConfig(configService as never) },
        AntivirusService,
        { provide: getModelToken(TermsConfig.name), useValue: {} },
        { provide: getModelToken(DataPrivacyConfig.name), useValue: {} },
        { provide: getModelToken(AlertConfig.name), useValue: alertConfigModel },
        { provide: StorageService, useValue: {} },
        { provide: CACHE_MANAGER, useValue: { clear: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RoleGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ValidationExceptionFilter(), new PayloadTooLargeExceptionFilter());
    await app.init();
    return app;
  };

  const putAlert = () =>
    request(app.getHttpServer()).put('/config/alert').field('message', 'Alert').field('isVisible', 'true');

  const persistedUpdate = () => updateOne.mock.calls[0][1].$set;

  beforeEach(() => {
    jest.clearAllMocks();
    updateOne.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await app?.close();
    await daemon?.stop();
    daemon = undefined;
  });

  const startDaemon = async (reply: string) => {
    daemon = new StubClamdServer({ reply });
    const port = await daemon.start();
    return { AV_ENABLED: 'true', AV_HOST: '127.0.0.1', AV_PORT: String(port) };
  };

  describe('with a logo in the request body', () => {
    it('answers 204 and persists no logo at all', async () => {
      await createApp(await startDaemon('stream: OK\0'));

      await putAlert().field('logoBase64', 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=').expect(204);

      expect(persistedUpdate()).not.toHaveProperty('logoBase64');
      expect(persistedUpdate().message).toBe('Alert');
    });

    it('does not submit the body value to the scanner, because it is never stored', async () => {
      await createApp(await startDaemon('stream: OK\0'));

      await putAlert().field('logoBase64', 'data:image/png;base64,AAAA').expect(204);

      expect(daemon.received.some((bytes) => bytes.includes('zINSTREAM'))).toBe(false);
    });

    /**
     * An empty value carries no image content, so it is the one body value the endpoint acts on.
     * Mongoose strips an undefined value out of a $set, so removal has to be an explicit $unset.
     */
    it('removes the stored logo on an empty value', async () => {
      await createApp(await startDaemon('stream: OK\0'));

      await putAlert().field('logoBase64', '').expect(204);

      expect(updateOne.mock.calls[0][1].$unset).toEqual({ logoBase64: 1 });
      expect(persistedUpdate()).not.toHaveProperty('logoBase64');
    });

    it('leaves the stored logo alone when the field is omitted', async () => {
      await createApp(await startDaemon('stream: OK\0'));

      await putAlert().expect(204);

      expect(updateOne.mock.calls[0][1]).not.toHaveProperty('$unset');
      expect(persistedUpdate()).not.toHaveProperty('logoBase64');
    });
  });

  describe('with an uploaded logo', () => {
    const attach = (content: Buffer | string) =>
      putAlert().attach('logo', Buffer.isBuffer(content) ? content : Buffer.from(content), {
        filename: 'logo.png',
        contentType: 'image/png',
      });

    it('scans it, answers 204 and persists the scanned bytes', async () => {
      await createApp(await startDaemon('stream: OK\0'));

      await attach(PNG).expect(204);

      expect(persistedUpdate().logoBase64).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
      expect(daemon.received.some((bytes) => bytes.includes('zINSTREAM'))).toBe(true);
    });

    it('answers 422 with the VirusDetected code and persists nothing', async () => {
      await createApp(await startDaemon('stream: Eicar-Test-Signature FOUND\0'));

      const response = await attach(EICAR).expect(422);

      expect(response.body.errors[0].code).toBe(UploadError.VirusDetected);
      expect(updateOne).not.toHaveBeenCalled();
    });

    // The logo is a path from before Phase 1, so a scanner outage treats it as the proposal uploads (S8).
    it('keeps the upload during a scanner outage while the proposal uploads stay open', async () => {
      await createApp({
        AV_ENABLED: 'true',
        AV_HOST: '127.0.0.1',
        AV_PORT: '1',
        AV_TIMEOUT_MS: '500',
        AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'true',
        AV_FAIL_OPEN_CONFIGURATION_UPLOADS: 'false',
      });

      await attach(PNG).expect(204);

      expect(persistedUpdate().logoBase64).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    });

    it('refuses the upload during a scanner outage when the proposal uploads fail closed', async () => {
      await createApp({
        AV_ENABLED: 'true',
        AV_HOST: '127.0.0.1',
        AV_PORT: '1',
        AV_TIMEOUT_MS: '500',
        AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'false',
        AV_FAIL_OPEN_CONFIGURATION_UPLOADS: 'true',
      });

      const response = await attach(PNG).expect(503);

      expect(response.body.errors[0].code).toBe(UploadError.VirusScannerUnavailable);
      expect(updateOne).not.toHaveBeenCalled();
    });

    it('persists the scanned upload when the body also carries a logo', async () => {
      await createApp(await startDaemon('stream: OK\0'));

      await attach(PNG).field('logoBase64', 'data:image/svg+xml;base64,PHN2Zy8+').expect(204);

      expect(persistedUpdate().logoBase64).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    });
  });
});
