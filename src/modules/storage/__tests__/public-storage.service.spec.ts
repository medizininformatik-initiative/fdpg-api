import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PublicStorageService } from '../public-storage.service';
import { NotFoundException } from '@nestjs/common';
import { loadEsm } from 'load-esm';
import { ContentTypeSource, ContentTypeVerdict } from 'src/shared/utils/detect-content-type.util';

// `file-type` is ESM only and cannot be loaded by the CommonJS Jest runtime.
jest.mock('load-esm', () => ({
  loadEsm: jest.fn(),
}));

const loadEsmMock = loadEsm as jest.Mock;
const fileTypeFromBuffer = jest.fn();

const baseConfig = {
  S3_PUBLIC_ENDPOINT: 's3.eu-central-4.ionoscloud.com',
  S3_PUBLIC_PORT: '443',
  S3_PUBLIC_USE_SSL: 'true',
  S3_PUBLIC_BUCKET_NAME: 'fdpg-public-dev',
  S3_PUBLIC_ACCESSKEY: 'test-access-key',
  S3_PUBLIC_SECRETKEY: 'test-secret-key',
};
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { VirusDetectedException, VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';

describe('PublicStorageService', () => {
  let service: PublicStorageService;
  let configService: ConfigService;

  const antivirusService = {
    assertFileIsAcceptable: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AntivirusService>;

  const mockConfigService = {
    get: jest.fn((key: string) => baseConfig[key]),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    loadEsmMock.mockResolvedValue({ fileTypeFromBuffer });
    fileTypeFromBuffer.mockResolvedValue(undefined);
    (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublicStorageService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: AntivirusService,
          useValue: antivirusService,
        },
      ],
    }).compile();

    service = module.get<PublicStorageService>(PublicStorageService);
    configService = module.get<ConfigService>(ConfigService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getPublicUrl', () => {
    it('should generate correct public URL', () => {
      const blobName = 'test-file.pdf';
      const url = service.getPublicUrl(blobName);
      expect(url).toBe('https://fdpg-public-dev.s3.eu-central-4.ionoscloud.com/test-file.pdf');
    });

    it('should generate correct public URL with nested path', () => {
      const blobName = 'documents/2024/test-file.pdf';
      const url = service.getPublicUrl(blobName);
      expect(url).toBe('https://fdpg-public-dev.s3.eu-central-4.ionoscloud.com/documents/2024/test-file.pdf');
    });
  });

  describe('uploadFile', () => {
    const mockFile = {
      fieldname: 'file',
      buffer: Buffer.from('test'),
      size: 4,
      mimetype: 'text/plain',
      originalname: 'test.txt',
    } as Express.Multer.File;

    it('should throw error when upload fails', async () => {
      // Mock the minioClient.putObject to throw an error
      jest.spyOn(service['minioClient'], 'putObject').mockRejectedValue(new Error('Upload failed'));

      await expect(service.uploadFile('test.txt', mockFile)).rejects.toThrow();
    });

    it('scans the file before writing it, keyed on the purpose it carries', async () => {
      const order: string[] = [];
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockImplementationOnce(async () => {
        order.push('scan');
      });
      jest.spyOn(service['minioClient'], 'putObject').mockImplementation(async () => {
        order.push('putObject');
        return {} as any;
      });

      await service.uploadFile('test.txt', mockFile, UseCaseUpload.ReportUpload);

      expect(order).toEqual(['scan', 'putObject']);
      expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledWith(mockFile, {
        context: 'test.txt',
        purpose: UseCaseUpload.ReportUpload,
      });
    });

    it('marks an object the gate kept without a scan, so a later scan can find it', async () => {
      const putObject = jest.spyOn(service['minioClient'], 'putObject').mockResolvedValue({} as any);
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValueOnce({ scanned: false });

      await service.uploadFile('test.txt', mockFile, UseCaseUpload.ReportUpload);

      expect(putObject.mock.calls[0][4]).toEqual(expect.objectContaining({ unscanned: 'true' }));
    });

    it('leaves the marker off an object that was scanned clean', async () => {
      const putObject = jest.spyOn(service['minioClient'], 'putObject').mockResolvedValue({} as any);
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockResolvedValueOnce({ scanned: true });

      await service.uploadFile('test.txt', mockFile, UseCaseUpload.ReportUpload);

      expect(putObject.mock.calls[0][4]).not.toHaveProperty('unscanned');
    });

    it('writes nothing to the anonymously readable bucket when the file is infected', async () => {
      const putObject = jest.spyOn(service['minioClient'], 'putObject').mockResolvedValue({} as any);
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

      await expect(service.uploadFile('test.txt', mockFile)).rejects.toBeInstanceOf(VirusDetectedException);
      expect(putObject).not.toHaveBeenCalled();
    });

    it('writes nothing when the scan could not be performed', async () => {
      const putObject = jest.spyOn(service['minioClient'], 'putObject').mockResolvedValue({} as any);
      (antivirusService.assertFileIsAcceptable as jest.Mock).mockRejectedValueOnce(
        new VirusScannerUnavailableException(),
      );

      await expect(service.uploadFile('test.txt', mockFile)).rejects.toBeInstanceOf(VirusScannerUnavailableException);
      expect(putObject).not.toHaveBeenCalled();
    });
  });

  describe('uploadFile - content type detection', () => {
    const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n');

    const uploadedFile = {
      fieldname: 'file',
      buffer: pdfBuffer,
      size: pdfBuffer.length,
      mimetype: 'application/pdf',
      originalname: 'document.pdf',
    } as unknown as Express.Multer.File;

    const stubPutObject = (target: PublicStorageService) =>
      jest.spyOn(target['minioClient'], 'putObject').mockResolvedValue({} as any);

    it('should inspect the file before writing the object', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      const putObject = stubPutObject(service);

      await service.uploadFile('blob', uploadedFile);

      expect(loadEsmMock).toHaveBeenCalledWith('file-type');
      expect(putObject).toHaveBeenCalledTimes(1);
    });

    it('should warn about a mismatch but still upload the file', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'png', mime: 'image/png' });
      const putObject = stubPutObject(service);
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();

      await service.uploadFile('blob', uploadedFile);

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          verdict: ContentTypeVerdict.Mismatch,
          declaredMimetype: 'application/pdf',
          detectedMimetype: 'image/png',
          blobName: 'blob',
          source: ContentTypeSource.Upload,
        }),
      );
      expect(putObject).toHaveBeenCalledTimes(1);
    });

    it('should not log a plain match', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });
      stubPutObject(service);
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
      const debug = jest.spyOn(service['logger'], 'debug').mockImplementation();

      await service.uploadFile('blob', uploadedFile);

      expect(warn).not.toHaveBeenCalled();
      expect(debug).not.toHaveBeenCalled();
    });

    it('should inspect files promoted from the private bucket and tag them as a copy', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'png', mime: 'image/png' });
      const putObject = stubPutObject(service);
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();

      await service.uploadFile('blob', uploadedFile, undefined, ContentTypeSource.Copy);

      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ source: ContentTypeSource.Copy }));
      expect(putObject).toHaveBeenCalledTimes(1);
    });

    it('should warn and still upload the file when the detector fails', async () => {
      loadEsmMock.mockRejectedValue(new Error('ERR_REQUIRE_ESM'));
      const putObject = stubPutObject(service);
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();

      await service.uploadFile('blob', uploadedFile);

      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ detectionFailed: true }));
      expect(putObject).toHaveBeenCalledTimes(1);
    });

    it('should still upload the file when the detector throws', async () => {
      fileTypeFromBuffer.mockRejectedValue(new TypeError('boom'));
      const putObject = stubPutObject(service);

      await service.uploadFile('blob', uploadedFile);

      expect(putObject).toHaveBeenCalledTimes(1);
    });

    it('should handle a non-Buffer file body without running the detector', async () => {
      const putObject = stubPutObject(service);

      await service.uploadFile('blob', { ...uploadedFile, buffer: 'bufferMock' } as unknown as Express.Multer.File);

      expect(loadEsmMock).not.toHaveBeenCalled();
      expect(putObject).toHaveBeenCalledTimes(1);
    });
  });

  describe('blobExists', () => {
    it('should return true when blob exists', async () => {
      jest.spyOn(service['minioClient'], 'statObject').mockResolvedValue({} as any);
      const exists = await service.blobExists('test.txt');
      expect(exists).toBe(true);
    });

    it('should return false when blob does not exist', async () => {
      jest.spyOn(service['minioClient'], 'statObject').mockRejectedValue(new Error('Not found'));
      const exists = await service.blobExists('nonexistent.txt');
      expect(exists).toBe(false);
    });
  });

  describe('deleteBlob', () => {
    it('should not throw error when blob does not exist', async () => {
      jest.spyOn(service, 'blobExists').mockResolvedValue(false);
      await expect(service.deleteBlob('nonexistent.txt')).resolves.not.toThrow();
    });
  });

  describe('deleteManyBlobs', () => {
    it('should call removeObjects to delete many blobs', async () => {
      jest.spyOn(service['minioClient'], 'removeObjects').mockResolvedValue(undefined as any);
      await service.deleteManyBlobs(['blob1.txt', 'blob2.txt']);
      expect(service['minioClient'].removeObjects).toHaveBeenCalledTimes(1);
    });
  });
});
