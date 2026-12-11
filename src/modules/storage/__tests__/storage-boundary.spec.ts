import * as fs from 'fs';
import * as path from 'path';
import { UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { MAX_UPLOAD_BYTES } from 'src/shared/constants/upload-types';
import { createMulterOptions } from 'src/shared/utils/multer-options.util';

const SOURCE_ROOT = path.resolve(__dirname, '../../..');

const sourceFiles = (directory: string): string[] =>
  fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(full);
      }
      return entry.isFile() && entry.name.endsWith('.ts') ? [full] : [];
    })
    .filter((file) => !/\.spec\.ts$|\.int-spec\.ts$|[\\/]__tests__[\\/]/.test(file));

/**
 * Every client call that creates or replaces a stored object, including the two that hand a caller
 * the means to write one: a presigned write URL escapes the gate exactly as a direct write would.
 */
const OBJECT_WRITE = /\.(putObject|fPutObject|copyObject|composeObject|presignedPutObject|presignedPostPolicy)\(/;

/**
 * Reading the bytes of an uploaded file, rather than handing the file to a storage service. A file
 * read this way is embedded somewhere else, so the storage boundary cannot gate it.
 *
 * These are textual patterns, not program analysis, and they are deliberately over-approximate:
 * flagging a file that turns out to be harmless costs a second look, while missing one costs the
 * invariant. What they cannot see: a buffer reached through a helper or handed to another
 * function, a property name assembled at runtime, and content that arrives as something other
 * than a file. A green result means no known shape is left unguarded. It is not proof that every
 * ingestion path is scanned, and a new upload handler still has to be read.
 */
const UPLOADED_BYTE_READS = [
  // file.buffer.toString('base64'), file.buffer.subarray(0, 4)
  /\.buffer\.[A-Za-z]+\(/,
  // Buffer.from(file.buffer), Buffer.concat([file.buffer, rest])
  /Buffer\.(from|concat|compare|byteLength)\([^)]*\.buffer\b/,
  // const bytes = file.buffer — an alias leaves every pattern above behind
  /(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=;]+)?=\s*[A-Za-z_$][\w$.]*\.buffer\b/,
  // const { buffer } = file
  /(?:const|let|var)\s+\{[^}]*\bbuffer\b[^}]*}\s*=/,
];

const readsUploadedBytes = (contents: string): boolean => UPLOADED_BYTE_READS.some((pattern) => pattern.test(contents));

const SCANS = /assertFileIsAcceptable|assertFilesAreAcceptable/;

const relativeTo = (files: string[]) =>
  files.map((file) => path.relative(SOURCE_ROOT, file).replace(/\\/g, '/')).sort();

/**
 * The gate is a structural property rather than a review discipline: every ingestion path reaches
 * object storage through one of the two upload methods, so there is no route left to exempt.
 */
describe('storage write boundary', () => {
  it('writes to object storage only from the two storage services', () => {
    const offenders = sourceFiles(SOURCE_ROOT).filter((file) => {
      const contents = fs.readFileSync(file, 'utf8');
      return OBJECT_WRITE.test(contents);
    });

    expect(relativeTo(offenders)).toEqual([
      'modules/storage/public-storage.service.ts',
      'modules/storage/storage.service.ts',
    ]);
  });

  it('scans earlier in the same method as every object-storage write', () => {
    const files = ['modules/storage/storage.service.ts', 'modules/storage/public-storage.service.ts'];
    const methodStart = /^ {2}(private |public )?(async )?[A-Za-z]+\(/;

    for (const file of files) {
      const lines = fs.readFileSync(path.join(SOURCE_ROOT, file), 'utf8').split('\n');

      lines.forEach((line, index) => {
        if (!OBJECT_WRITE.test(line)) {
          return;
        }

        let start = index;
        while (start > 0 && !methodStart.test(lines[start])) {
          start--;
        }

        const methodBodyBeforeWrite = lines.slice(start, index).join('\n');
        expect(methodBodyBeforeWrite).toContain('assertFileIsAcceptable');
      });
    }
  });

  /**
   * The boundary above only covers what reaches the object store. A file whose bytes are read out
   * and embedded somewhere else, as the alert banner logo is embedded in the alert config, leaves
   * that boundary behind and has to carry its own gate.
   */
  it('scans in every file that reads the bytes of an uploaded file', () => {
    const offenders = sourceFiles(SOURCE_ROOT).filter((file) => {
      const contents = fs.readFileSync(file, 'utf8');
      return readsUploadedBytes(contents) && !SCANS.test(contents);
    });

    // Content-type detection reads a header to classify a file and keeps nothing, so the bytes it
    // touches never leave the storage boundary that called it. Anything else appearing here is a
    // path that embeds uploaded bytes without a gate of its own.
    expect(relativeTo(offenders)).toEqual(['shared/utils/detect-content-type.util.ts']);
  });

  describe('the patterns that find an uploaded file read outside the storage boundary', () => {
    it.each([
      ['a direct read', "const base64 = file.buffer.toString('base64');"],
      ['a slice', 'const header = file.buffer.subarray(0, 4);'],
      ['a copy through Buffer.from', 'const copy = Buffer.from(file.buffer);'],
      ['a concatenation', 'const whole = Buffer.concat([file.buffer, trailer]);'],
      ['an alias', 'const bytes = file.buffer;'],
      ['an alias carrying a type annotation', 'const bytes: Buffer = logo.buffer;'],
      ['a destructured alias', 'const { buffer } = file;'],
      ['a destructured alias among other fields', 'const { originalname, buffer, mimetype } = logo;'],
    ])('detects %s', (_label, snippet) => {
      expect(readsUploadedBytes(snippet)).toBe(true);
    });

    it.each([
      ['handing the file to a storage service', 'await this.storageService.uploadFile(blobName, file, user);'],
      ['a buffer that did not come from an upload', 'const buffer = await this.pdfEngine.render(proposal);'],
      ['a mimetype check', 'validateMimetype(file, supportedMimetypes);'],
      ['reading the declared size', 'if (file.size > limit) {'],
    ])('leaves %s alone', (_label, snippet) => {
      expect(readsUploadedBytes(snippet)).toBe(false);
    });
  });

  /**
   * One rule decides an outage. The two group settings are read by a single helper, which only
   * the scanner-failure path calls, so no call site can hold an opinion of its own and no change
   * there can let a detected infection through.
   */
  it('decides an outage in exactly one place, from the group of the upload purpose', () => {
    const service = fs.readFileSync(path.join(SOURCE_ROOT, 'modules/antivirus/antivirus.service.ts'), 'utf8');

    // The startup log names the active policy, which is a report rather than a decision.
    const logging = service.slice(service.indexOf('private logResolvedConfiguration'));
    const decisionCode = service.replace(logging, '');

    expect(decisionCode.match(/this\.failsOpen\(/g)).toHaveLength(1);
    expect(decisionCode.match(/this\.config\.failOpen[A-Za-z]*/g)).toHaveLength(2);

    const failureHandler = decisionCode.slice(decisionCode.indexOf('private handleScannerFailure'));
    expect(failureHandler).toContain('this.failsOpen(group)');
  });

  it('leaves no option on the gate that could override the group', () => {
    const service = fs.readFileSync(path.join(SOURCE_ROOT, 'modules/antivirus/antivirus.service.ts'), 'utf8');
    const options = service.slice(service.indexOf('export interface ScanGateOptions'));

    expect(options.slice(0, options.indexOf('}'))).toEqual(expect.not.stringContaining('FailOpen'));
  });
});

describe('multer options', () => {
  const optionsFor = () => createMulterOptions(UseCaseUpload.ReportUpload);

  it('keeps multer on memory storage so no rejected upload is written to local disk', () => {
    const options = optionsFor();

    expect(options).not.toHaveProperty('storage');
    expect(options).not.toHaveProperty('dest');
  });

  it('takes the file size limit from UPLOAD_MAX_FILE_SIZE', () => {
    const previous = process.env.UPLOAD_MAX_FILE_SIZE;
    process.env.UPLOAD_MAX_FILE_SIZE = '1234';

    try {
      expect(optionsFor().limits.fileSize).toBe(1234);
    } finally {
      process.env.UPLOAD_MAX_FILE_SIZE = previous;
    }
  });

  it('falls back to the code default when the variable is absent', () => {
    const previous = process.env.UPLOAD_MAX_FILE_SIZE;
    delete process.env.UPLOAD_MAX_FILE_SIZE;

    try {
      expect(optionsFor().limits.fileSize).toBe(MAX_UPLOAD_BYTES);
    } finally {
      process.env.UPLOAD_MAX_FILE_SIZE = previous;
    }
  });

  it('fails rather than silently widening the limit on an unparseable value', () => {
    const previous = process.env.UPLOAD_MAX_FILE_SIZE;
    process.env.UPLOAD_MAX_FILE_SIZE = '24MB';

    try {
      expect(() => optionsFor()).toThrow(/UPLOAD_MAX_FILE_SIZE/);
    } finally {
      process.env.UPLOAD_MAX_FILE_SIZE = previous;
    }
  });
});
