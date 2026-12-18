import { loadEsm } from 'load-esm';
import {
  CONTENT_TYPE_DETECTION_BYTES,
  ContentTypeSource,
  ContentTypeVerdict,
  detectContentType,
  getContentTypeSource,
  logContentTypeDetection,
} from '../detect-content-type.util';

jest.mock('load-esm', () => ({
  loadEsm: jest.fn(),
}));

const loadEsmMock = loadEsm as jest.Mock;

/**
 * `file-type` is ESM only and cannot be loaded by the CommonJS Jest runtime without
 * --experimental-vm-modules, so the loader is mocked. The real ESM path is covered by the
 * runtime smoke check documented in the README.
 */
const fileTypeFromBuffer = jest.fn();

const BACKSLASH = String.fromCharCode(92);

const fixtures = {
  pdf: Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n'),
  png: Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d]),
    Buffer.from('IHDR'),
    Buffer.alloc(17),
  ]),
  rtf: Buffer.from(`{${BACKSLASH}rtf1${BACKSLASH}ansi${BACKSLASH}deff0 Hello}`),
  xml: Buffer.from('<?xml version="1.0" encoding="UTF-8"?><root/>'),
  text: Buffer.from('Just some plain text.\n'),
  json: Buffer.from('{"a":1,"b":[2,3]}'),
};

const asFile = (overrides: Partial<Express.Multer.File>): Express.Multer.File =>
  ({
    mimetype: 'application/pdf',
    originalname: 'document.pdf',
    buffer: fixtures.pdf,
    size: fixtures.pdf.length,
    ...overrides,
  }) as Express.Multer.File;

describe('detect-content-type.util', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    loadEsmMock.mockResolvedValue({ fileTypeFromBuffer });
    fileTypeFromBuffer.mockResolvedValue(undefined);
  });

  describe('detectContentType - matches', () => {
    it('should report a match for a valid PDF declared as PDF', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });

      const result = await detectContentType(asFile({}));

      expect(result).toEqual({
        verdict: ContentTypeVerdict.Match,
        declaredMimetype: 'application/pdf',
        detectedMimetype: 'application/pdf',
        detectedExtension: 'pdf',
        filenameExtension: 'pdf',
        detectionFailed: false,
      });
    });

    it('should report a match for a valid PNG declared as PNG', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'png', mime: 'image/png' });

      const result = await detectContentType(
        asFile({ mimetype: 'image/png', originalname: 'image.png', buffer: fixtures.png }),
      );

      expect(result.verdict).toEqual(ContentTypeVerdict.Match);
      expect(result.detectedMimetype).toEqual('image/png');
      expect(result.filenameExtension).toEqual('png');
    });

    it('should normalize the declared mime type before comparing', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'xml', mime: 'application/xml' });

      const result = await detectContentType(asFile({ mimetype: 'Application/XML; charset=utf-8' }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Match);
      expect(result.declaredMimetype).toEqual('application/xml');
    });

    it('should only hand the leading bytes to the detector', async () => {
      const buffer = Buffer.alloc(CONTENT_TYPE_DETECTION_BYTES + 5_000, 0x41);
      Buffer.from('%PDF-1.4').copy(buffer);

      await detectContentType(asFile({ buffer, size: buffer.length }));

      const inspected = fileTypeFromBuffer.mock.calls[0][0];
      expect(inspected.length).toEqual(CONTENT_TYPE_DETECTION_BYTES);
      // subarray returns a view, so no copy of the file is made
      expect(inspected.buffer).toBe(buffer.buffer);
    });
  });

  describe('detectContentType - mismatch', () => {
    it('should report a mismatch for a PDF declared as PNG', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });

      const result = await detectContentType(asFile({ mimetype: 'image/png', originalname: 'fake.png' }));

      expect(result).toEqual({
        verdict: ContentTypeVerdict.Mismatch,
        declaredMimetype: 'image/png',
        detectedMimetype: 'application/pdf',
        detectedExtension: 'pdf',
        filenameExtension: 'png',
        detectionFailed: false,
      });
    });

    it('should not treat a filename extension as proof of the type', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });

      const result = await detectContentType(asFile({ mimetype: 'image/png', originalname: 'fake.png' }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Mismatch);
    });
  });

  describe('detectContentType - aliases', () => {
    // Every detected type below is one file-type@21.1.0 can actually emit; see the
    // supportedMimeTypes export. Declared types come from the client and are unrestricted.
    const aliasCases: Array<[string, string, string]> = [
      ['text/rtf', 'application/rtf', 'rtf'],
      ['text/richtext', 'application/rtf', 'rtf'],
      ['text/xml', 'application/xml', 'xml'],
      ['image/svg+xml', 'application/xml', 'xml'],
      ['application/msword', 'application/x-cfb', 'cfb'],
      ['application/msexcel', 'application/x-cfb', 'cfb'],
      ['application/mspowerpoint', 'application/x-cfb', 'cfb'],
      ['image/x-bmp', 'image/bmp', 'bmp'],
      ['image/x-ms-bmp', 'image/bmp', 'bmp'],
      ['image/heic', 'image/heif', 'heic'],
      ['image/heic', 'image/heic-sequence', 'heic'],
      ['image/heic', 'image/heif-sequence', 'heic'],
      ['image/heif', 'image/heic', 'heic'],
      ['image/heif', 'image/heic-sequence', 'heic'],
      ['image/heif', 'image/heif-sequence', 'heic'],
    ];

    it.each(aliasCases)('should treat declared %s detected as %s as an alias', async (declared, detected, ext) => {
      fileTypeFromBuffer.mockResolvedValue({ ext, mime: detected });

      const result = await detectContentType(asFile({ mimetype: declared, buffer: fixtures.rtf }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Alias);
      expect(result.declaredMimetype).toEqual(declared);
      expect(result.detectedMimetype).toEqual(detected);
    });

    it('should not alias an unrelated pair', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'png', mime: 'image/png' });

      const result = await detectContentType(asFile({ mimetype: 'text/rtf', buffer: fixtures.rtf }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Mismatch);
    });
  });

  describe('detectContentType - prototype keys in the declared mime type', () => {
    // The declared type is attacker controlled. An object-literal alias map would resolve these
    // to inherited members and throw outside the detector's error handling.
    const prototypeKeys = [
      'constructor',
      '__proto__',
      'CONSTRUCTOR',
      '__PROTO__',
      'toString',
      'valueOf',
      'hasOwnProperty',
      'isPrototypeOf',
      'propertyIsEnumerable',
      'toLocaleString',
    ];

    it.each(prototypeKeys)('should treat %s as an ordinary declared mime type', async (declared) => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });

      const result = await detectContentType(asFile({ mimetype: declared }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Mismatch);
      expect(result.declaredMimetype).toEqual(declared.toLowerCase());
      expect(result.detectedMimetype).toEqual('application/pdf');
      expect(result.detectionFailed).toBe(false);
    });

    it.each(prototypeKeys)('should not throw for %s', async (declared) => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });

      await expect(detectContentType(asFile({ mimetype: declared }))).resolves.toBeDefined();
    });

    it('should report a match when a prototype key is also the detected type', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'x', mime: 'constructor' });

      const result = await detectContentType(asFile({ mimetype: 'constructor' }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Match);
    });

    it('should not resolve a prototype key to an alias list', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'rtf', mime: 'application/rtf' });

      const result = await detectContentType(asFile({ mimetype: '__proto__' }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Mismatch);
    });
  });

  describe('detectContentType - zip containers', () => {
    it('should report a match when a real OOXML signature is detected', async () => {
      fileTypeFromBuffer.mockResolvedValue({
        ext: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      const result = await detectContentType(
        asFile({
          mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          originalname: 'report.docx',
        }),
      );

      expect(result.verdict).toEqual(ContentTypeVerdict.Match);
      expect(result.detectedExtension).toEqual('docx');
    });

    it('should report a mismatch when an OOXML file is declared as something else', async () => {
      fileTypeFromBuffer.mockResolvedValue({
        ext: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      const result = await detectContentType(asFile({ mimetype: 'application/pdf' }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Mismatch);
    });

    it.each([
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.oasis.opendocument.text',
      'application/vnd.oasis.opendocument.spreadsheet',
      'application/vnd.oasis.opendocument.chart',
    ])('should be inconclusive when %s is only detected as a plain zip', async (declared) => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'zip', mime: 'application/zip' });

      const result = await detectContentType(asFile({ mimetype: declared }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectedMimetype).toEqual('application/zip');
    });

    it('should not promote a plain zip to an office document', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'zip', mime: 'application/zip' });

      const result = await detectContentType(asFile({ mimetype: 'application/vnd.oasis.opendocument.text' }));

      expect(result.verdict).not.toEqual(ContentTypeVerdict.Match);
      expect(result.verdict).not.toEqual(ContentTypeVerdict.Alias);
    });

    it('should report a match for a zip declared as a zip', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'zip', mime: 'application/zip' });

      const result = await detectContentType(asFile({ mimetype: 'application/zip' }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Match);
    });
  });

  describe('detectContentType - inconclusive input', () => {
    it('should be inconclusive for plain text, which has no signature', async () => {
      fileTypeFromBuffer.mockResolvedValue(undefined);

      const result = await detectContentType(
        asFile({ mimetype: 'text/plain', originalname: 'notes.txt', buffer: fixtures.text }),
      );

      expect(result).toEqual({
        verdict: ContentTypeVerdict.Inconclusive,
        declaredMimetype: 'text/plain',
        filenameExtension: 'txt',
        detectionFailed: false,
      });
    });

    it('should be inconclusive for JSON, which has no signature', async () => {
      fileTypeFromBuffer.mockResolvedValue(undefined);

      const result = await detectContentType(
        asFile({ mimetype: 'application/json', originalname: 'query.json', buffer: fixtures.json }),
      );

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(false);
    });

    it('should be inconclusive and skip the detector for an empty buffer', async () => {
      const result = await detectContentType(asFile({ buffer: Buffer.alloc(0), size: 0 }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(false);
      expect(loadEsmMock).not.toHaveBeenCalled();
    });

    it('should be inconclusive for a one byte buffer', async () => {
      const result = await detectContentType(asFile({ buffer: Buffer.from([0x25]), size: 1 }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(false);
    });

    it('should treat a truncated file as inconclusive, not as a detector failure', async () => {
      const endOfStream = new Error('End-Of-Stream');
      endOfStream.name = 'EndOfStreamError';
      fileTypeFromBuffer.mockRejectedValue(endOfStream);

      const result = await detectContentType(asFile({ buffer: Buffer.from('%PD'), size: 3 }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(false);
      expect(result.detectionError).toBeUndefined();
    });

    it.each([
      ['a missing file', undefined],
      ['a null file', null],
    ])('should be inconclusive and skip the detector for %s', async (_name, file) => {
      const result = await detectContentType(file as undefined);

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(false);
      expect(loadEsmMock).not.toHaveBeenCalled();
    });

    it.each([
      ['a string buffer', 'bufferMock'],
      ['a missing buffer', undefined],
      ['a plain object buffer', {}],
      ['an array buffer', [1, 2, 3]],
    ])('should be inconclusive and skip the detector for %s', async (_name, buffer) => {
      const result = await detectContentType(asFile({ buffer: buffer as unknown as Buffer }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(false);
      expect(loadEsmMock).not.toHaveBeenCalled();
    });

    it('should be inconclusive when no mime type is declared', async () => {
      fileTypeFromBuffer.mockResolvedValue({ ext: 'pdf', mime: 'application/pdf' });

      const result = await detectContentType(asFile({ mimetype: undefined }));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.declaredMimetype).toBeUndefined();
      expect(result.detectedMimetype).toEqual('application/pdf');
      expect(result.detectionFailed).toBe(false);
    });
  });

  describe('detectContentType - filename extension', () => {
    it.each([
      ['document.pdf', 'pdf'],
      ['archive.tar.gz', 'gz'],
      ['UPPER.PDF', 'pdf'],
      ['no-extension', undefined],
      ['trailing.', undefined],
      ['.hidden', undefined],
      ['weird.name with spaces', undefined],
      ['long.extensionwaytoolong', undefined],
    ])('should derive %s as %s', async (originalname, expected) => {
      const result = await detectContentType(asFile({ originalname }));

      expect(result.filenameExtension).toEqual(expected);
    });

    it('should ignore a non-string originalname', async () => {
      const result = await detectContentType(asFile({ originalname: 42 as unknown as string }));

      expect(result.filenameExtension).toBeUndefined();
    });
  });

  describe('detectContentType - detector failures', () => {
    it('should flag a rejected ESM loader as a detection failure', async () => {
      loadEsmMock.mockRejectedValue(new Error('ERR_REQUIRE_ESM'));

      const result = await detectContentType(asFile({}));

      expect(result.verdict).toEqual(ContentTypeVerdict.Inconclusive);
      expect(result.detectionFailed).toBe(true);
      expect(result.detectionError).toContain('ERR_REQUIRE_ESM');
      expect(result.detectedMimetype).toBeUndefined();
    });

    it('should flag an unexpected detector exception as a detection failure', async () => {
      fileTypeFromBuffer.mockRejectedValue(new TypeError('boom'));

      const result = await detectContentType(asFile({}));

      expect(result.detectionFailed).toBe(true);
      expect(result.detectionError).toEqual('TypeError: boom');
    });

    it('should flag a non-error rejection as a detection failure', async () => {
      loadEsmMock.mockRejectedValue('plain string failure');

      const result = await detectContentType(asFile({}));

      expect(result.detectionFailed).toBe(true);
      expect(result.detectionError).toEqual('plain string failure');
    });

    it('should flag a module without fileTypeFromBuffer as a detection failure', async () => {
      loadEsmMock.mockResolvedValue({});

      const result = await detectContentType(asFile({}));

      expect(result.detectionFailed).toBe(true);
      expect(result.detectionError).toContain('fileTypeFromBuffer');
    });

    it('should never report a detector failure as a match', async () => {
      loadEsmMock.mockRejectedValue(new Error('nope'));

      const result = await detectContentType(asFile({}));

      expect(result.verdict).not.toEqual(ContentTypeVerdict.Match);
      expect(result.verdict).not.toEqual(ContentTypeVerdict.Alias);
    });
  });

  describe('getContentTypeSource', () => {
    it('should classify a multipart upload as upload', () => {
      expect(getContentTypeSource({ fieldname: 'file' } as Express.Multer.File)).toEqual(ContentTypeSource.Upload);
    });

    it.each([
      ['a file without fieldname', {}],
      ['an empty fieldname', { fieldname: '' }],
      ['a non-string fieldname', { fieldname: 1 }],
      ['a missing file', undefined],
    ])('should classify %s as generated', (_name, file) => {
      expect(getContentTypeSource(file as Express.Multer.File)).toEqual(ContentTypeSource.Generated);
    });
  });

  describe('logContentTypeDetection', () => {
    const logger = { warn: jest.fn(), debug: jest.fn() };
    const context = { blobName: 'PROPOSAL/123/abc', size: 1234, source: ContentTypeSource.Upload };

    beforeEach(() => jest.clearAllMocks());

    it('should not log a plain match', () => {
      logContentTypeDetection(
        logger,
        {
          verdict: ContentTypeVerdict.Match,
          declaredMimetype: 'application/pdf',
          detectedMimetype: 'application/pdf',
          detectionFailed: false,
        },
        context,
      );

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).not.toHaveBeenCalled();
    });

    it('should log a mismatch as a warning with structured fields', () => {
      logContentTypeDetection(
        logger,
        {
          verdict: ContentTypeVerdict.Mismatch,
          declaredMimetype: 'image/png',
          detectedMimetype: 'application/pdf',
          detectedExtension: 'pdf',
          filenameExtension: 'png',
          detectionFailed: false,
        },
        context,
      );

      expect(logger.debug).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith({
        event: 'file-content-type-detection',
        verdict: ContentTypeVerdict.Mismatch,
        detectionFailed: false,
        blobName: 'PROPOSAL/123/abc',
        source: ContentTypeSource.Upload,
        declaredMimetype: 'image/png',
        detectedMimetype: 'application/pdf',
        detectedExtension: 'pdf',
        filenameExtension: 'png',
        size: 1234,
      });
    });

    it.each([ContentTypeVerdict.Alias, ContentTypeVerdict.Inconclusive])('should log %s at debug level', (verdict) => {
      logContentTypeDetection(logger, { verdict, declaredMimetype: 'text/rtf', detectionFailed: false }, context);

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('should log a detection failure as a warning including the error', () => {
      logContentTypeDetection(
        logger,
        {
          verdict: ContentTypeVerdict.Inconclusive,
          declaredMimetype: 'application/pdf',
          detectionFailed: true,
          detectionError: 'Error: loader exploded',
        },
        context,
      );

      expect(logger.debug).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ detectionFailed: true, detectionError: 'Error: loader exploded' }),
      );
    });

    it('should distinguish generated files from uploads', () => {
      logContentTypeDetection(
        logger,
        { verdict: ContentTypeVerdict.Inconclusive, declaredMimetype: 'application/json', detectionFailed: false },
        { blobName: 'PROPOSAL/123/def', size: 10, source: ContentTypeSource.Generated },
      );

      expect(logger.debug).toHaveBeenCalledWith(expect.objectContaining({ source: ContentTypeSource.Generated }));
    });

    it('should never log file content, filenames or user identifiers', () => {
      logContentTypeDetection(
        logger,
        {
          verdict: ContentTypeVerdict.Mismatch,
          declaredMimetype: 'image/png',
          detectedMimetype: 'application/pdf',
          filenameExtension: 'png',
          detectionFailed: false,
        },
        context,
      );

      const payload = logger.warn.mock.calls[0][0];
      expect(Object.keys(payload).sort()).toEqual(
        [
          'blobName',
          'declaredMimetype',
          'detectedExtension',
          'detectedMimetype',
          'detectionFailed',
          'event',
          'filenameExtension',
          'size',
          'source',
          'verdict',
        ].sort(),
      );
    });
  });
});
