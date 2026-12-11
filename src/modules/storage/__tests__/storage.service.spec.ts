import { ConfigService } from '@nestjs/config';
import { StorageService } from '../storage.service';
import * as minio from 'minio';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { getError } from 'test/get-error';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { NotFoundException } from '@nestjs/common';
import { loadEsm } from 'load-esm';
import { ContentTypeSource, ContentTypeVerdict } from 'src/shared/utils/detect-content-type.util';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { VirusDetectedException, VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';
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

  const antivirusService = {
    assertFileIsAcceptable: jest.fn().mockResolvedValue(undefined),
    assertFilesAreAcceptable: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AntivirusService>;

  beforeEach(() => {
    jest.clearAllMocks();
    loadEsmMock.mockResolvedValue({ fileTypeFromBuffer });
    fileTypeFromBuffer.mockResolvedValue(undefined);
    (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValue(undefined);
    jest.spyOn(minio, 'Client').mockReturnValue(clientMock as unknown as minio.Client);
    storageService = new StorageService(configService as unknown as ConfigService, antivirusService);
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
      fieldname: 'file',
      mimetype: SupportedMimetype.Pdf,
      originalname: 'originalname',
      buffer: Buffer.from('bufferMock'),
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

    it('should not run the detector when the body is not a Buffer', async () => {
      const nonBufferFile = { ...file, buffer: 'bufferMock' } as unknown as Express.Multer.File;

      await storageService.uploadFile(blobName, nonBufferFile, user);

      expect(loadEsmMock).not.toHaveBeenCalled();
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('scans the file before writing it', async () => {
      const order: string[] = [];
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockImplementationOnce(async () => {
        order.push('scan');
      });
      clientMock.putObject.mockImplementationOnce(async () => {
        order.push('putObject');
      });

      await storageService.uploadFile(blobName, file, user);

      expect(order).toEqual(['scan', 'putObject']);
      expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledWith(file, {
        context: blobName,
        purpose: undefined,
      });
    });

    it('marks an object the gate kept without a scan, so a later scan can find it', async () => {
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValueOnce({ scanned: false });

      await storageService.uploadFile(blobName, file, user);

      expect(clientMock.putObject.mock.calls[0][4]).toEqual(expect.objectContaining({ unscanned: 'true' }));
    });

    it('leaves the marker off an object that was scanned clean', async () => {
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValueOnce({ scanned: true });

      await storageService.uploadFile(blobName, file, user);

      expect(clientMock.putObject.mock.calls[0][4]).not.toHaveProperty('unscanned');
    });

    it('writes nothing when the file is rejected as infected', async () => {
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

      const error = await getError(async () => await storageService.uploadFile(blobName, file, user));

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(clientMock.putObject).not.toHaveBeenCalled();
    });

    it('writes nothing when the scan could not be performed', async () => {
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockRejectedValueOnce(
        new VirusScannerUnavailableException(),
      );

      const error = await getError(async () => await storageService.uploadFile(blobName, file, user));

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(clientMock.putObject).not.toHaveBeenCalled();
    });

    it('keeps the user-supplied filename out of the object key', async () => {
      await storageService.uploadFile(blobName, { ...file, originalname: 'evil name.pdf' }, user);

      expect(clientMock.putObject).toHaveBeenCalledWith(
        expect.anything(),
        blobName,
        expect.anything(),
        file.size,
        expect.anything(),
      );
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

    const createService = () => new StorageService(configService as unknown as ConfigService, antivirusService);

    it('should inspect the file before writing the object', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      const service = createService();

      await service.uploadFile(blobName, uploadedFile, user);

      expect(loadEsmMock).toHaveBeenCalledWith('file-type');
      expect(fileTypeFromBuffer).toHaveBeenCalledTimes(1);
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('passes the upload purpose to the scan gate', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      const service = createService();

      await service.uploadFile(blobName, uploadedFile, user, UseCaseUpload.ProposalPDF);

      expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledWith(uploadedFile, {
        context: blobName,
        purpose: UseCaseUpload.ProposalPDF,
      });
    });

    it('never submits a file the API generated itself', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      const generated = { ...uploadedFile };
      delete (generated as Partial<Express.Multer.File>).fieldname;
      const service = createService();

      await service.uploadFile(blobName, generated, user);

      expect(antivirusService.assertFileIsAcceptable).not.toHaveBeenCalled();
      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
      expect(clientMock.putObject.mock.calls[0][4]).not.toHaveProperty('unscanned');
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
    it('should tag the public upload as a copy so the detection log names the source', async () => {
      const publicStorageService = {
        isAvailable: jest.fn().mockReturnValue(true),
        uploadFile: jest.fn(),
        getPublicUrl: jest.fn().mockReturnValue('https://public/target'),
      };
      const service = new StorageService(
        configService as unknown as ConfigService,
        antivirusService,
        publicStorageService as unknown as PublicStorageService,
      );

      clientMock.statObject.mockResolvedValue({ metaData: { 'content-type': 'application/pdf' } });
      clientMock.getObject.mockResolvedValue([Buffer.from('%PDF-1.4')]);

      const url = await service.copyToPublicBucketWithName('source', 'target');

      expect(url).toEqual('https://public/target');
      expect(publicStorageService.uploadFile).toHaveBeenCalledWith(
        'target',
        expect.anything(),
        undefined,
        ContentTypeSource.Copy,
      );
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
    const objectStream = (content: string) => ({
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(content);
      },
    });

    // Minio reads metadata back with lower-cased keys and the x-amz-meta- prefix stripped.
    const storedMetaData = {
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="report.pdf"',
      userlocation: 'UKL',
      userid: 'uploader-id',
    };

    const mockSourceObject = (content = 'promoted content', metaData: Record<string, string> = storedMetaData) => {
      clientMock.statObject.mockResolvedValueOnce('exists');
      clientMock.getObject.mockResolvedValueOnce(objectStream(content));
      clientMock.statObject.mockResolvedValueOnce({ metaData });
    };

    const promotionMetadata = () => clientMock.putObject.mock.calls[0][4];

    it('should throw NotFoundException if blob does not exist', async () => {
      clientMock.statObject.mockRejectedValueOnce('doesnotexist');

      const call = storageService.copyToPublicBucket(blobName);
      const error = await getError(async () => await call);

      expect(error).toBeInstanceOf(NotFoundException);
    });

    it('should copy blob to public bucket', async () => {
      mockSourceObject();

      await storageService.copyToPublicBucket(blobName);

      expect(clientMock.putObject).toHaveBeenCalledTimes(1);
    });

    it('re-scans the object on promotion rather than trusting its recorded state', async () => {
      mockSourceObject();

      await storageService.copyToPublicBucket(blobName);

      expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledWith(
        expect.objectContaining({ originalname: blobName }),
        { context: blobName },
      );
    });

    it('never server-side copies an object into the public bucket unscanned', async () => {
      mockSourceObject();

      await storageService.copyToPublicBucket(blobName);

      expect(clientMock.copyObject).not.toHaveBeenCalled();
    });

    it('carries the metadata of the source object into the public bucket', async () => {
      mockSourceObject();

      await storageService.copyToPublicBucket(blobName);

      expect(promotionMetadata()).toEqual({
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="report.pdf"',
        userLocation: 'UKL',
        userId: 'uploader-id',
      });
    });

    it('writes only the content type when the source object carries nothing else', async () => {
      mockSourceObject('promoted content', { 'content-type': 'application/pdf' });

      await storageService.copyToPublicBucket(blobName);

      expect(promotionMetadata()).toEqual({ 'Content-Type': 'application/pdf' });
    });

    it('writes nothing to the public bucket when the promotion scan rejects the object', async () => {
      mockSourceObject();
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

      const error = await getError(async () => await storageService.copyToPublicBucket(blobName));

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(clientMock.putObject).not.toHaveBeenCalled();
      expect(clientMock.copyObject).not.toHaveBeenCalled();
    });

    it('writes nothing to the public bucket when the promotion gate refuses the object', async () => {
      mockSourceObject();
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockRejectedValueOnce(
        new VirusScannerUnavailableException(),
      );

      const error = await getError(async () => await storageService.copyToPublicBucket(blobName));

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(clientMock.putObject).not.toHaveBeenCalled();
    });

    /**
     * Promotion re-reads and re-scans the bytes, so the marker on the source object says nothing
     * about this write and is replaced rather than carried over.
     */
    it('re-evaluates the marker instead of carrying the source object over', async () => {
      mockSourceObject('promoted content', { 'content-type': 'application/pdf', unscanned: 'true' });
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValueOnce({ scanned: true });

      await storageService.copyToPublicBucket(blobName);

      expect(promotionMetadata()).not.toHaveProperty('unscanned');
    });

    it('marks the promoted object when the promotion itself could not scan it', async () => {
      mockSourceObject('promoted content', { 'content-type': 'application/pdf' });
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValueOnce({ scanned: false });

      await storageService.copyToPublicBucket(blobName);

      expect(promotionMetadata()).toEqual(expect.objectContaining({ unscanned: 'true' }));
    });

    describe('with the PublicStorageService branch configured', () => {
      let publicStorageService: jest.Mocked<PublicStorageService>;

      beforeEach(() => {
        publicStorageService = {
          isAvailable: jest.fn().mockReturnValue(true),
          uploadFile: jest.fn().mockResolvedValue(undefined),
          getPublicUrl: jest.fn().mockReturnValue('https://public/url'),
        } as unknown as jest.Mocked<PublicStorageService>;

        storageService = new StorageService(
          configService as unknown as ConfigService,
          antivirusService,
          publicStorageService,
        );
      });

      it('promotes through the public upload method, which scans at its own boundary', async () => {
        mockSourceObject();

        const url = await storageService.copyToPublicBucket(blobName);

        expect(publicStorageService.uploadFile).toHaveBeenCalledWith(
          blobName,
          expect.objectContaining({ size: 16 }),
          undefined,
          ContentTypeSource.Copy,
        );
        expect(clientMock.copyObject).not.toHaveBeenCalled();
        expect(url).toBe('https://public/url');
      });

      it('propagates a rejection from the public upload method', async () => {
        mockSourceObject();
        publicStorageService.uploadFile.mockRejectedValueOnce(new VirusDetectedException());

        const error = await getError(async () => await storageService.copyToPublicBucket(blobName));

        expect(error).toBeInstanceOf(VirusDetectedException);
      });
    });
  });
});
