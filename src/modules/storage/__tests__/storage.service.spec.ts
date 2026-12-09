import { ConfigService } from '@nestjs/config';
import { StorageService } from '../storage.service';
import * as minio from 'minio';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { getError } from 'test/get-error';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { NotFoundException } from '@nestjs/common';
import { loadEsm } from 'load-esm';
import { ContentTypeSource, ContentTypeVerdict } from 'src/shared/utils/detect-content-type.util';
import { PublicStorageService } from '../public-storage.service';

// `file-type` is ESM only and cannot be loaded by the CommonJS Jest runtime.
jest.mock('load-esm', () => ({
  loadEsm: jest.fn(),
}));

const loadEsmMock = loadEsm as jest.Mock;
const fileTypeFromBuffer = jest.fn();

describe('StorageService', () => {
  const blobName = 'blobName';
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

  const configService = {
    get: jest.fn().mockReturnValue('MOCK'),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    loadEsmMock.mockResolvedValue({ fileTypeFromBuffer });
    fileTypeFromBuffer.mockResolvedValue(undefined);
    jest.spyOn(minio, 'Client').mockReturnValue(clientMock as unknown as minio.Client);
    storageService = new StorageService(configService as unknown as ConfigService);
  });

  it('should be defined and setup', () => {
    expect(storageService).toBeDefined();
  });

  describe('uploadFile', () => {
    const user = {
      userId: 'userId',
      miiLocation: 'Charité',
    } as unknown as IRequestUser;

    const file = {
      mimetype: SupportedMimetype.Pdf,
      originalname: 'originalname',
      buffer: 'bufferMock',
      size: 123,
    } as unknown as Express.Multer.File;

    it('should throw for invalid mimetypes', async () => {
      const fileMock = {
        ...file,
        mimetype: 'nope',
      };
      const call = storageService.uploadFile(blobName, fileMock, user);
      const error = await getError(async () => await call);

      expect(error).toBeInstanceOf(ValidationException);
    });

    it('should call the containerClient to upload the blob', async () => {
      await storageService.uploadFile(blobName, file, user);
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should throw if the containerClient fails', async () => {
      clientMock.putObject.mockRejectedValueOnce('errror');
      const call = storageService.uploadFile(blobName, file, user);
      const error = await getError(async () => await call);

      expect(error).toBeInstanceOf(Error);
    });

    it('should not run the detector for the existing non-Buffer file mock', async () => {
      await storageService.uploadFile(blobName, file, user);

      expect(loadEsmMock).not.toHaveBeenCalled();
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });
  });

  describe('uploadFile - content type detection', () => {
    const user = {
      userId: 'userId',
      miiLocation: 'Charité',
    } as unknown as IRequestUser;

    const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n');

    const uploadedFile = {
      fieldname: 'file',
      mimetype: SupportedMimetype.Pdf,
      originalname: 'document.pdf',
      buffer: pdfBuffer,
      size: pdfBuffer.length,
    } as unknown as Express.Multer.File;

    const createService = () => new StorageService(configService as unknown as ConfigService);

    it('should inspect the file before writing the object', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      const service = createService();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(loadEsmMock).toHaveBeenCalledWith('file-type');
      expect(fileTypeFromBuffer).toHaveBeenCalledTimes(1);
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should not log a plain match', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      const service = createService();
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
      const debug = jest.spyOn(service['logger'], 'debug').mockImplementation();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(warn).not.toHaveBeenCalled();
      expect(debug).not.toHaveBeenCalled();
    });

    it('should warn about a mismatch but still upload the file', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'png', mime: 'image/png' });
      const service = createService();
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          verdict: ContentTypeVerdict.Mismatch,
          declaredMimetype: 'application/pdf',
          detectedMimetype: 'image/png',
          blobName,
          source: ContentTypeSource.Upload,
          size: pdfBuffer.length,
        }),
      );
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should log an alias at debug level and upload the file', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'cfb', mime: 'application/x-cfb' });
      const service = createService();
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
      const debug = jest.spyOn(service['logger'], 'debug').mockImplementation();

      await service.uploadFile(blobName, { ...uploadedFile, mimetype: SupportedMimetype.MsWord }, user);

      expect(warn).not.toHaveBeenCalled();
      expect(debug).toHaveBeenCalledWith(expect.objectContaining({ verdict: ContentTypeVerdict.Alias }));
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should upload a file whose type cannot be detected', async () => {
      fileTypeFromBuffer.mockResolvedValue(undefined);
      const service = createService();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should mark api generated files as such', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'png', mime: 'image/png' });
      const service = createService();
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
      const generatedFile = { ...uploadedFile, fieldname: undefined } as unknown as Express.Multer.File;

      await service.uploadFile(blobName, generatedFile, user);

      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ source: ContentTypeSource.Generated }));
    });

    it('should warn and still upload the file when the detector fails', async () => {
      loadEsmMock.mockRejectedValue(new Error('ERR_REQUIRE_ESM'));
      const service = createService();
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ detectionFailed: true }));
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should still upload the file when the detector throws', async () => {
      fileTypeFromBuffer.mockRejectedValue(new TypeError('boom'));
      const service = createService();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('should still upload a truncated file', async () => {
      const endOfStream = new Error('End-Of-Stream');
      endOfStream.name = 'EndOfStreamError';
      fileTypeFromBuffer.mockRejectedValue(endOfStream);
      const service = createService();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });
  });

  describe('copyToPublicBucketWithName', () => {
    it('should tag the public upload as a copy so it is not inspected twice', async () => {
      const publicStorageService = {
        isAvailable: jest.fn().mockReturnValue(true),
        uploadFile: jest.fn(),
        getPublicUrl: jest.fn().mockReturnValue('https://public/target'),
      };
      const service = new StorageService(
        configService as unknown as ConfigService,
        publicStorageService as unknown as PublicStorageService,
      );

      clientMock.statObject.mockResolvedValue({ metaData: { 'content-type': 'application/pdf' } });
      clientMock.getObject.mockResolvedValue([Buffer.from('%PDF-1.4')]);

      const url = await service.copyToPublicBucketWithName('source', 'target');

      expect(url).toEqual('https://public/target');
      expect(publicStorageService.uploadFile).toHaveBeenCalledWith('target', expect.anything(), ContentTypeSource.Copy);
    });
  });

  describe('getSasUrl', () => {
    it('should throw if the blob does not exist', async () => {
      clientMock.statObject.mockRejectedValueOnce('doesnotexist');

      const call = storageService.getSasUrl(blobName);
      const error = await getError(async () => await call);

      expect(error).toBeInstanceOf(NotFoundException);
    });

    it('should generate presigned download URL', async () => {
      const resultUrl = 'resultUrl';
      clientMock.statObject.mockResolvedValueOnce('exists');
      clientMock.presignedGetObject.mockResolvedValueOnce(resultUrl);
      const result = await storageService.getSasUrl(blobName);
      expect(result).toEqual(resultUrl);
    });
  });

  describe('deleteBlob', () => {
    it('should call the blobClient to delete the blob', async () => {
      await storageService.deleteBlob(blobName);
      expect(clientMock.removeObject).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteManyBlobs', () => {
    it('should call the blobBatchClient to delete many blobs', async () => {
      await storageService.deleteManyBlobs(['blobName1', 'blobName2']);
      expect(clientMock.removeObjects).toHaveBeenCalledTimes(1);
    });
  });

  describe('copyToPublicBucket', () => {
    it('should throw NotFoundException if blob does not exist', async () => {
      clientMock.statObject.mockRejectedValueOnce('doesnotexist');

      const call = storageService.copyToPublicBucket(blobName);
      const error = await getError(async () => await call);

      expect(error).toBeInstanceOf(NotFoundException);
    });

    it('should copy blob to public bucket', async () => {
      clientMock.statObject.mockResolvedValueOnce('exists');
      clientMock.copyObject.mockResolvedValueOnce({});

      await storageService.copyToPublicBucket(blobName);

      expect(clientMock.copyObject).toHaveBeenCalledTimes(1);
    });
  });
});
