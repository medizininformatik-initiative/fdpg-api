import { ConfigService } from '@nestjs/config';
import { loadEsm } from 'load-esm';
import * as minio from 'minio';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { getError } from 'test/get-error';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { StorageService } from '../storage.service';

// `file-type` is ESM only and cannot be loaded by the CommonJS Jest runtime.
jest.mock('load-esm', () => ({
  loadEsm: jest.fn(),
}));

const loadEsmMock = loadEsm as jest.Mock;
const fileTypeFromBuffer = jest.fn();

const codeOf = (error: unknown): string | undefined => (error as ValidationException)?.validationErrors?.[0]?.code;

describe('StorageService upload checks', () => {
  const blobName = 'blobName';
  const user = { userId: 'userId', miiLocation: 'Charité' } as unknown as IRequestUser;

  let storageService: StorageService;

  const clientMock = {
    putObject: jest.fn(),
    statObject: jest.fn(),
    removeObject: jest.fn(),
    removeObjects: jest.fn(),
    presignedGetObject: jest.fn(),
    copyObject: jest.fn(),
    getObject: jest.fn(),
  };

  const configService = { get: jest.fn().mockReturnValue('MOCK') };

  // Multer always sets `fieldname`; without it the file counts as one the API generated.
  const uploadedFile = (
    mimetype: SupportedMimetype,
    overrides: Partial<Express.Multer.File> = {},
  ): Express.Multer.File =>
    ({
      fieldname: 'file',
      mimetype,
      originalname: 'originalname',
      buffer: Buffer.from('content'),
      size: 123,
      ...overrides,
    }) as unknown as Express.Multer.File;

  const detectedAs = (mime: string, ext: string) => fileTypeFromBuffer.mockResolvedValue({ mime, ext });

  const antivirusService = {
    assertFileIsAcceptable: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AntivirusService>;

  const originalMode = process.env.UPLOAD_TYPE_CHECK_MODE;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.UPLOAD_TYPE_CHECK_MODE;
    loadEsmMock.mockResolvedValue({ fileTypeFromBuffer });
    fileTypeFromBuffer.mockResolvedValue(undefined);
    jest.spyOn(minio, 'Client').mockReturnValue(clientMock as unknown as minio.Client);
    storageService = new StorageService(configService as unknown as ConfigService, antivirusService);
  });

  afterAll(() => {
    if (originalMode === undefined) {
      delete process.env.UPLOAD_TYPE_CHECK_MODE;
    } else {
      process.env.UPLOAD_TYPE_CHECK_MODE = originalMode;
    }
  });

  it('refuses a type the purpose does not accept, whatever the mode', async () => {
    const error = await getError(async () =>
      storageService.uploadFile(blobName, uploadedFile(SupportedMimetype.Pdf), user, UseCaseUpload.ReportUpload),
    );

    expect(error).toBeInstanceOf(ValidationException);
    expect(codeOf(error)).toBe(BadRequestError.UploadMimetypeNotSupported);
    expect(clientMock.putObject).not.toHaveBeenCalled();
  });

  describe('in the default observe mode', () => {
    it('stores a file whose content contradicts its type', async () => {
      detectedAs('application/zip', 'zip');

      await storageService.uploadFile(blobName, uploadedFile(SupportedMimetype.Pdf), user, UseCaseUpload.ContractDraft);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('accepts every type in the full list', async () => {
      await storageService.uploadFile(blobName, uploadedFile(SupportedMimetype.Svg), user, UseCaseUpload.ContractDraft);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });
  });

  describe('in enforce mode', () => {
    beforeEach(() => {
      process.env.UPLOAD_TYPE_CHECK_MODE = 'enforce';
    });

    it('refuses content that contradicts the declared type', async () => {
      detectedAs('application/pdf', 'pdf');

      const error = await getError(async () =>
        storageService.uploadFile(blobName, uploadedFile(SupportedMimetype.Png), user, UseCaseUpload.ContractDraft),
      );

      expect(codeOf(error)).toBe(BadRequestError.UploadContentTypeMismatch);
      expect(clientMock.putObject).not.toHaveBeenCalled();
    });

    it('stores a file whose content matches', async () => {
      detectedAs('image/png', 'png');

      await storageService.uploadFile(blobName, uploadedFile(SupportedMimetype.Png), user, UseCaseUpload.ContractDraft);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('accepts a file with no signature rather than refusing it for being undetectable', async () => {
      const file = uploadedFile(SupportedMimetype.Text, { buffer: Buffer.from('plain words\n') });

      await storageService.uploadFile(blobName, file, user, UseCaseUpload.ContractDraft);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('refuses a file with no signature when the probe contradicts it', async () => {
      const file = uploadedFile(SupportedMimetype.Json, { buffer: Buffer.from('{ not json') });

      const error = await getError(async () =>
        storageService.uploadFile(blobName, file, user, UseCaseUpload.ContractDraft),
      );

      expect(codeOf(error)).toBe(BadRequestError.UploadContentTypeMismatch);
      expect(clientMock.putObject).not.toHaveBeenCalled();
    });

    it('still stores files the API generated', async () => {
      detectedAs('application/zip', 'zip');
      const generated = { ...uploadedFile(SupportedMimetype.Pdf), fieldname: undefined };

      await storageService.uploadFile(blobName, generated as Express.Multer.File, user);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });
  });
});
