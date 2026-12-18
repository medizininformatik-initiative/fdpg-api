import { ConfigService } from '@nestjs/config';
import * as minio from 'minio';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { getError } from 'test/get-error';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { PublicStorageService } from '../public-storage.service';

jest.mock('load-esm', () => ({
  loadEsm: jest.fn().mockResolvedValue({ fileTypeFromBuffer: jest.fn().mockResolvedValue(undefined) }),
}));

const file = {
  fieldname: 'file',
  mimetype: SupportedMimetype.Pdf,
  originalname: 'originalname',
  buffer: Buffer.from('content'),
  size: 7,
} as unknown as Express.Multer.File;

const NOT_CONFIGURED = 'PublicStorageService is not configured. Set S3_PUBLIC_* environment variables.';

const antivirusService = {
  assertFileIsAcceptable: jest.fn().mockResolvedValue(undefined),
} as unknown as jest.Mocked<AntivirusService>;

const serviceWith = (values: Record<string, string | undefined>): PublicStorageService => {
  const configService = { get: jest.fn((key: string) => values[key]) };
  return new PublicStorageService(configService as unknown as ConfigService, antivirusService);
};

const fullConfiguration = {
  S3_PUBLIC_ENDPOINT: 'files.example.org',
  S3_PUBLIC_BUCKET_NAME: 'public',
  S3_PUBLIC_ACCESSKEY: 'access',
  S3_PUBLIC_SECRETKEY: 'secret',
  S3_PUBLIC_PORT: '443',
  S3_PUBLIC_USE_SSL: 'true',
};

describe('PublicStorageService without configuration', () => {
  let service: PublicStorageService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = serviceWith({});
  });

  it('reports that it is unavailable', () => {
    expect(service.isAvailable()).toBe(false);
  });

  it('refuses to upload', async () => {
    const error = await getError(async () => service.uploadFile('blobName', file));

    expect((error as Error).message).toBe(NOT_CONFIGURED);
  });

  it('refuses to build a public url', () => {
    expect(() => service.getPublicUrl('blobName')).toThrow(NOT_CONFIGURED);
  });

  it('refuses to read an object', async () => {
    const error = await getError(async () => service.getObject('blobName'));

    expect((error as Error).message).toBe(NOT_CONFIGURED);
  });

  it('answers that no blob exists rather than failing', async () => {
    await expect(service.blobExists('blobName')).resolves.toBe(false);
  });

  it('skips a deletion instead of failing', async () => {
    await expect(service.deleteBlob('blobName')).resolves.toBeUndefined();
    await expect(service.deleteManyBlobs(['a', 'b'])).resolves.toBeUndefined();
  });

  it('is unavailable when only part of the configuration is present', () => {
    expect(serviceWith({ S3_PUBLIC_ENDPOINT: 'files.example.org' }).isAvailable()).toBe(false);
    expect(serviceWith({ ...fullConfiguration, S3_PUBLIC_SECRETKEY: undefined }).isAvailable()).toBe(false);
  });
});

describe('PublicStorageService when configured', () => {
  const clientMock = {
    putObject: jest.fn(),
    statObject: jest.fn(),
    removeObject: jest.fn(),
    removeObjects: jest.fn(),
    getObject: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(minio, 'Client').mockReturnValue(clientMock as unknown as minio.Client);
  });

  const configured = (overrides: Record<string, string | undefined> = {}): PublicStorageService =>
    serviceWith({ ...fullConfiguration, ...overrides });

  describe('getPublicUrl', () => {
    it('uses the virtual-hosted form for a domain name', () => {
      expect(configured().getPublicUrl('logo.png')).toBe('https://public.files.example.org/logo.png');
    });

    it('uses the path form for an ip address', () => {
      const url = configured({
        S3_PUBLIC_ENDPOINT: '127.0.0.1',
        S3_PUBLIC_PORT: '9000',
        S3_PUBLIC_USE_SSL: 'false',
      }).getPublicUrl('logo.png');

      expect(url).toBe('http://127.0.0.1:9000/public/logo.png');
    });

    it('uses the path form for localhost', () => {
      const url = configured({
        S3_PUBLIC_ENDPOINT: 'localhost',
        S3_PUBLIC_PORT: '9000',
        S3_PUBLIC_USE_SSL: 'false',
      }).getPublicUrl('logo.png');

      expect(url).toBe('http://localhost:9000/public/logo.png');
    });

    it('leaves out the port when it is the default for the protocol', () => {
      const url = configured({
        S3_PUBLIC_ENDPOINT: '10.0.0.1',
        S3_PUBLIC_PORT: '80',
        S3_PUBLIC_USE_SSL: 'false',
      }).getPublicUrl('logo.png');

      expect(url).toBe('http://10.0.0.1/public/logo.png');
    });
  });

  describe('blobExists', () => {
    it('is true when the object can be read', async () => {
      clientMock.statObject.mockResolvedValueOnce({});

      await expect(configured().blobExists('logo.png')).resolves.toBe(true);
    });

    it('is false when the object cannot be read', async () => {
      clientMock.statObject.mockRejectedValueOnce(new Error('not found'));

      await expect(configured().blobExists('logo.png')).resolves.toBe(false);
    });
  });

  describe('getObject', () => {
    it('returns what the client returns', async () => {
      clientMock.getObject.mockResolvedValueOnce('stream');

      await expect(configured().getObject('logo.png')).resolves.toBe('stream');
    });

    it('passes a failure on', async () => {
      clientMock.getObject.mockRejectedValueOnce(new Error('boom'));

      const error = await getError(async () => configured().getObject('logo.png'));

      expect((error as Error).message).toBe('boom');
    });
  });

  describe('deleteBlob', () => {
    it('removes an object that exists', async () => {
      clientMock.statObject.mockResolvedValueOnce({});

      await configured().deleteBlob('logo.png');

      expect(clientMock.removeObject).toHaveBeenCalledWith('public', 'logo.png');
    });

    it('does nothing when the object is absent', async () => {
      clientMock.statObject.mockRejectedValueOnce(new Error('not found'));

      await configured().deleteBlob('logo.png');

      expect(clientMock.removeObject).not.toHaveBeenCalled();
    });

    it('passes a failure on', async () => {
      clientMock.statObject.mockResolvedValueOnce({});
      clientMock.removeObject.mockRejectedValueOnce(new Error('boom'));

      const error = await getError(async () => configured().deleteBlob('logo.png'));

      expect((error as Error).message).toBe('boom');
    });
  });

  describe('deleteManyBlobs', () => {
    it('removes every name given', async () => {
      await configured().deleteManyBlobs(['a', 'b']);

      expect(clientMock.removeObjects).toHaveBeenCalledWith('public', ['a', 'b']);
    });

    it('passes a failure on', async () => {
      clientMock.removeObjects.mockRejectedValueOnce(new Error('boom'));

      const error = await getError(async () => configured().deleteManyBlobs(['a']));

      expect((error as Error).message).toBe('boom');
    });
  });

  describe('uploadFile', () => {
    it('writes the object with a public-read header', async () => {
      await configured().uploadFile('logo.png', file);

      expect(clientMock.putObject).toHaveBeenCalledWith(
        'public',
        'logo.png',
        file.buffer,
        file.size,
        expect.objectContaining({ 'x-amz-acl': 'public-read' }),
      );
    });

    it('passes a failure on', async () => {
      clientMock.putObject.mockRejectedValueOnce(new Error('boom'));

      const error = await getError(async () => configured().uploadFile('logo.png', file));

      expect((error as Error).message).toBe('boom');
    });
  });
});
