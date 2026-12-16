import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { MAX_TEXT_IMAGE_BYTES } from 'src/shared/constants/upload-types';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { detectTextImageType } from '../image-signature.util';
import { TEXT_IMAGE_RESPONSE_HEADERS, textImageMulterOptions } from '../text-image-http.util';
import { TextImageKind } from '../text-image.enum';
import { TextImageService } from '../text-image.service';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
const SVG_WITH_DECLARATION = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
/** A Windows program: "MZ", then the DOS stub. */
const EXE = Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), Buffer.alloc(64)]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

const upload = (buffer: Buffer, originalname: string, mimetype: string) =>
  ({ fieldname: 'file', buffer, originalname, mimetype, size: buffer.length }) as Express.Multer.File;

const USER = { userId: 'admin-1', roles: ['Admin'] } as never;

describe('detectTextImageType (FDPG-6, FDPG-28)', () => {
  it('reads PNG and JPEG from the first bytes', () => {
    expect(detectTextImageType(PNG)).toBe(SupportedMimetype.Png);
    expect(detectTextImageType(JPEG)).toBe(SupportedMimetype.Jpeg);
  });

  it.each([
    ['SVG', SVG],
    ['SVG with an XML declaration', SVG_WITH_DECLARATION],
    ['GIF', GIF],
    ['a Windows program', EXE],
    ['HTML', HTML],
    ['a cut-off PNG signature', PNG.subarray(0, 4)],
    ['an empty file', Buffer.alloc(0)],
  ])('refuses %s', (_name, buffer) => {
    expect(detectTextImageType(buffer)).toBeUndefined();
  });

  it('refuses a missing buffer', () => {
    expect(detectTextImageType(undefined)).toBeUndefined();
    expect(detectTextImageType(null)).toBeUndefined();
  });
});

describe('TextImageService', () => {
  const imageModel = { create: jest.fn(), find: jest.fn(), findOne: jest.fn() };
  const storageService = { uploadFile: jest.fn(), getObject: jest.fn() };
  const service = new TextImageService(imageModel as never, storageService as never);
  const chain = (value: unknown) => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(value) }) });

  beforeEach(() => {
    jest.resetAllMocks();
    // Scanning is off (AV_ENABLED=false): the gate admits the file and reports it as not scanned.
    storageService.uploadFile.mockResolvedValue({ scanned: false });
  });

  describe('store', () => {
    it.each([
      ['PNG', PNG, 'steps.png', SupportedMimetype.Png],
      ['JPEG', JPEG, 'photo.jpeg', SupportedMimetype.Jpeg],
    ])('accepts a %s picture and records it as not scanned', async (_name, buffer, name, type) => {
      const result = await service.store(TextImageKind.Guide, upload(buffer, name, type), USER);

      expect(result).toEqual({ imageId: expect.any(String), mimetype: type, size: buffer.length });
      const [blobName, stored, , purpose] = storageService.uploadFile.mock.calls[0];
      expect(blobName).toBe(`guide/images/${result.imageId}`);
      expect(stored.mimetype).toBe(type);
      // The name the user gave goes nowhere: the stored object is named after its id.
      expect(stored.originalname).not.toContain(name);
      expect(purpose).toBe(ConfigUpload.GuideImage);
      expect(imageModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ imageId: result.imageId, kind: 'GUIDE', mimetype: type, scanned: false }),
      );
    });

    it('takes the type from the bytes, not from what the browser declared', async () => {
      await service.store(TextImageKind.Guide, upload(JPEG, 'picture.png', SupportedMimetype.Png), USER);
      expect(storageService.uploadFile.mock.calls[0][1].mimetype).toBe(SupportedMimetype.Jpeg);
    });

    it('records a picture of the guidance with its data source and purpose', async () => {
      const result = await service.store(
        TextImageKind.VariableGuidance,
        upload(PNG, 'a.png', SupportedMimetype.Png),
        USER,
        'GEMTEX',
      );
      const [blobName, , , purpose] = storageService.uploadFile.mock.calls[0];
      expect(blobName).toBe(`data-source-configs/guidance-images/${result.imageId}`);
      expect(purpose).toBe(ConfigUpload.GuidanceImage);
      expect(imageModel.create).toHaveBeenCalledWith(expect.objectContaining({ dataSourceKey: 'GEMTEX' }));
    });

    it('records a scanned file as scanned once scanning is on', async () => {
      storageService.uploadFile.mockResolvedValue({ scanned: true });
      await service.store(TextImageKind.Guide, upload(PNG, 'a.png', SupportedMimetype.Png), USER);
      expect(imageModel.create).toHaveBeenCalledWith(expect.objectContaining({ scanned: true }));
    });

    it.each([
      ['an SVG', SVG, 'drawing.svg', SupportedMimetype.Svg],
      ['an SVG declared as PNG', SVG, 'drawing.png', SupportedMimetype.Png],
      ['a GIF', GIF, 'anim.gif', SupportedMimetype.Gif],
      ['a renamed program', EXE, 'setup.png', SupportedMimetype.Png],
      ['an HTML page declared as JPEG', HTML, 'page.jpg', SupportedMimetype.Jpeg],
    ])('refuses %s and stores nothing', async (_name, buffer, name, type) => {
      await expect(service.store(TextImageKind.Guide, upload(buffer, name, type), USER)).rejects.toThrow(
        ValidationException,
      );
      expect(storageService.uploadFile).not.toHaveBeenCalled();
      expect(imageModel.create).not.toHaveBeenCalled();
    });

    it('refuses a file larger than 2 MB and stores nothing', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(MAX_TEXT_IMAGE_BYTES)]);
      await expect(
        service.store(TextImageKind.Guide, upload(big, 'big.png', SupportedMimetype.Png), USER),
      ).rejects.toThrow(PayloadTooLargeException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
    });

    it('accepts a file of exactly 2 MB', async () => {
      const limit = Buffer.concat([PNG, Buffer.alloc(MAX_TEXT_IMAGE_BYTES - PNG.length)]);
      await expect(
        service.store(TextImageKind.Guide, upload(limit, 'limit.png', SupportedMimetype.Png), USER),
      ).resolves.toEqual(expect.objectContaining({ size: MAX_TEXT_IMAGE_BYTES }));
    });

    it('refuses a request without a file', async () => {
      await expect(service.store(TextImageKind.Guide, undefined, USER)).rejects.toThrow(BadRequestException);
    });

    it('does not record the picture when the storage refuses it', async () => {
      storageService.uploadFile.mockRejectedValue(new BadRequestException('content mismatch'));
      await expect(
        service.store(TextImageKind.Guide, upload(PNG, 'a.png', SupportedMimetype.Png), USER),
      ).rejects.toThrow(BadRequestException);
      expect(imageModel.create).not.toHaveBeenCalled();
    });
  });

  describe('assertKnown and read', () => {
    it('refuses an id that is not a picture of this kind and data source', async () => {
      imageModel.find.mockReturnValue(chain([{ imageId: 'a' }]));
      await expect(service.assertKnown(TextImageKind.VariableGuidance, ['a', 'b'], 'GEMTEX')).rejects.toThrow(
        BadRequestException,
      );
      expect(imageModel.find).toHaveBeenCalledWith(
        { imageId: { $in: ['a', 'b'] }, kind: 'VARIABLE_GUIDANCE', dataSourceKey: 'GEMTEX' },
        { imageId: 1 },
      );
    });

    it('accepts known ids and an empty list', async () => {
      imageModel.find.mockReturnValue(chain([{ imageId: 'a' }]));
      await expect(service.assertKnown(TextImageKind.Guide, ['a'])).resolves.toBeUndefined();
      await expect(service.assertKnown(TextImageKind.Guide, [])).resolves.toBeUndefined();
    });

    it('reads a picture with its stored type', async () => {
      imageModel.findOne.mockReturnValue(chain({ blobName: 'guide/images/a', mimetype: SupportedMimetype.Png }));
      storageService.getObject.mockResolvedValue([Buffer.from('ab'), Buffer.from('c')]);

      await expect(service.read(TextImageKind.Guide, 'a')).resolves.toEqual({
        buffer: Buffer.from('abc'),
        mimetype: SupportedMimetype.Png,
      });
      expect(imageModel.findOne).toHaveBeenCalledWith({ imageId: 'a', kind: 'GUIDE' });
    });

    it('answers 404 for a picture of another kind or data source', async () => {
      imageModel.findOne.mockReturnValue(chain(null));
      await expect(service.read(TextImageKind.VariableGuidance, 'a', 'OTHER')).rejects.toThrow(NotFoundException);
      expect(storageService.getObject).not.toHaveBeenCalled();
    });
  });
});

describe('the HTTP side of pictures', () => {
  it('limits an upload to one file of 2 MB', () => {
    expect(textImageMulterOptions().limits).toEqual({ fileSize: MAX_TEXT_IMAGE_BYTES, files: 1 });
    expect(MAX_TEXT_IMAGE_BYTES).toBe(2_000_000);
  });

  it('serves a picture in place, with its stored type, never sniffed, and sandboxed', () => {
    expect(TEXT_IMAGE_RESPONSE_HEADERS(SupportedMimetype.Jpeg)).toEqual({
      'Content-Type': 'image/jpeg',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=300',
    });
  });
});
