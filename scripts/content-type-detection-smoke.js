/**
 * Smoke check for file content-type detection.
 *
 * The Jest unit tests must mock `load-esm`, because the CommonJS Jest runtime cannot load the
 * ESM-only `file-type` package without --experimental-vm-modules. This script runs the real
 * `load-esm` + `file-type` path against the real detector, in the same CommonJS mode the API
 * is compiled to.
 *
 * Run:  node scripts/content-type-detection-smoke.js
 */

require('ts-node').register({ project: 'tsconfig.json', transpileOnly: true });

const loadEsmModule = require('load-esm');
const { ContentTypeVerdict, detectContentType } = require('../src/shared/utils/detect-content-type.util');

const BACKSLASH = String.fromCharCode(92);

const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n');
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d]),
  Buffer.from('IHDR'),
  Buffer.alloc(17),
]);
const rtf = Buffer.from(`{${BACKSLASH}rtf1${BACKSLASH}ansi${BACKSLASH}deff0 Hello}`);
const text = Buffer.from('Just some plain text, no magic bytes at all.\n');
const truncatedPdf = Buffer.from('%PD');

const checks = [
  {
    name: 'PDF declared as PDF',
    file: { mimetype: 'application/pdf', originalname: 'doc.pdf', buffer: pdf },
    expect: { verdict: ContentTypeVerdict.Match, detectionFailed: false },
  },
  {
    name: 'PNG declared as PNG',
    file: { mimetype: 'image/png', originalname: 'img.png', buffer: png },
    expect: { verdict: ContentTypeVerdict.Match, detectionFailed: false },
  },
  {
    name: 'PDF declared as PNG (mismatch, must not block)',
    file: { mimetype: 'image/png', originalname: 'fake.png', buffer: pdf },
    expect: { verdict: ContentTypeVerdict.Mismatch, detectionFailed: false },
  },
  {
    name: 'RTF declared as text/rtf (alias)',
    file: { mimetype: 'text/rtf', originalname: 'doc.rtf', buffer: rtf },
    expect: { verdict: ContentTypeVerdict.Alias, detectionFailed: false },
  },
  {
    name: 'Plain text (unsupported type, inconclusive)',
    file: { mimetype: 'text/plain', originalname: 'notes.txt', buffer: text },
    expect: { verdict: ContentTypeVerdict.Inconclusive, detectionFailed: false },
  },
  {
    name: 'Truncated PDF header (inconclusive, not a detector failure)',
    file: { mimetype: 'application/pdf', originalname: 'cut.pdf', buffer: truncatedPdf },
    expect: { verdict: ContentTypeVerdict.Inconclusive, detectionFailed: false },
  },
  {
    name: 'Empty buffer',
    file: { mimetype: 'application/pdf', originalname: 'empty.pdf', buffer: Buffer.alloc(0) },
    expect: { verdict: ContentTypeVerdict.Inconclusive, detectionFailed: false },
  },
  {
    name: 'Non-Buffer body',
    file: { mimetype: 'application/pdf', originalname: 'mock.pdf', buffer: 'bufferMock' },
    expect: { verdict: ContentTypeVerdict.Inconclusive, detectionFailed: false },
  },
];

const run = async () => {
  let failures = 0;

  const report = (name, actual, expected) => {
    const ok = actual.verdict === expected.verdict && actual.detectionFailed === expected.detectionFailed;
    if (!ok) {
      failures += 1;
    }
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(52)} ` +
        `verdict=${actual.verdict} detected=${actual.detectedMimetype ?? '-'} ` +
        `ext=${actual.detectedExtension ?? '-'} detectionFailed=${actual.detectionFailed}` +
        (ok ? '' : `  (expected verdict=${expected.verdict} detectionFailed=${expected.detectionFailed})`),
    );
  };

  console.log('-- real load-esm + file-type path --');
  for (const check of checks) {
    report(check.name, await detectContentType(check.file), check.expect);
  }

  // An object-literal alias map resolves `constructor` to an inherited member and throws
  // outside the detector's error handling, so this runs in its own guard.
  console.log('\n-- prototype key as the declared mime type --');
  const prototypeCheck = 'Valid PDF declared as "constructor"';
  try {
    report(prototypeCheck, await detectContentType({ mimetype: 'constructor', originalname: 'doc.pdf', buffer: pdf }), {
      verdict: ContentTypeVerdict.Mismatch,
      detectionFailed: false,
    });
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${prototypeCheck.padEnd(52)} threw ${error.name}: ${error.message}`);
  }

  console.log('\n-- detector failure handling --');
  const originalLoadEsm = loadEsmModule.loadEsm;
  loadEsmModule.loadEsm = () => Promise.reject(new Error('simulated ESM loader failure'));
  try {
    report('ESM loader failure', await detectContentType({ mimetype: 'application/pdf', buffer: pdf }), {
      verdict: ContentTypeVerdict.Inconclusive,
      detectionFailed: true,
    });
  } finally {
    loadEsmModule.loadEsm = originalLoadEsm;
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll checks passed');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
