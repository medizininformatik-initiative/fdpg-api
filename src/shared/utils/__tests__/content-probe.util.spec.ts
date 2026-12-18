import * as JSZip from 'jszip';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { isProbeable, MAX_PROBE_BYTES, probeContent, ProbeVerdict } from '../content-probe.util';

const buildZip = async (entries: Record<string, string>): Promise<Buffer> => {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.file(name, content);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** Little-endian UTF-16 with a byte-order mark, as a spreadsheet exports plain text. */
const utf16Buffer = (text: string): Buffer => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);

describe('probeContent', () => {
  describe('office containers', () => {
    it('confirms a workbook that holds the workbook part', async () => {
      const buffer = await buildZip({ '[Content_Types].xml': '<Types />', 'xl/workbook.xml': '<workbook />' });

      const result = await probeContent(SupportedMimetype.MsExcelX, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('contradicts a document renamed to a workbook', async () => {
      const buffer = await buildZip({ 'word/document.xml': '<document />' });

      const result = await probeContent(SupportedMimetype.MsExcelX, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Contradicted);
    });

    it('confirms a word document that holds the document part', async () => {
      const buffer = await buildZip({ 'word/document.xml': '<document />' });

      const result = await probeContent(SupportedMimetype.MsWordX, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('does not conclude anything from bytes that are not a container', async () => {
      const result = await probeContent(SupportedMimetype.MsExcelX, Buffer.from('not a zip at all'));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });
  });

  describe('opendocument containers', () => {
    it('confirms a spreadsheet whose mimetype entry agrees', async () => {
      const buffer = await buildZip({ mimetype: SupportedMimetype.OpendocumentSpreadsheet });

      const result = await probeContent(SupportedMimetype.OpendocumentSpreadsheet, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('contradicts a text document declared as a spreadsheet', async () => {
      const buffer = await buildZip({ mimetype: SupportedMimetype.OpendocumentText });

      const result = await probeContent(SupportedMimetype.OpendocumentSpreadsheet, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Contradicted);
    });

    it('contradicts a container with no mimetype entry', async () => {
      const buffer = await buildZip({ 'content.xml': '<office />' });

      const result = await probeContent(SupportedMimetype.OpendocumentSpreadsheet, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Contradicted);
    });
  });

  describe('formats with no signature', () => {
    it('confirms a comma separated file with a consistent column count', async () => {
      const result = await probeContent(SupportedMimetype.Csv, Buffer.from('a,b,c\n1,2,3\n4,5,6\n'));

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('confirms a semicolon separated file', async () => {
      const result = await probeContent(SupportedMimetype.Csv, Buffer.from('a;b\n1;2\n'));

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('counts a quoted delimiter as part of the field', async () => {
      const result = await probeContent(SupportedMimetype.Csv, Buffer.from('a,b\n"one,two",3\n'));

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('does not refuse a single-column file, which is still valid', async () => {
      const result = await probeContent(SupportedMimetype.Csv, Buffer.from('header\nvalue\n'));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });

    it('contradicts binary content declared as a delimited file', async () => {
      const result = await probeContent(SupportedMimetype.Csv, Buffer.from([0x00, 0x01, 0x02, 0x00]));

      expect(result.verdict).toBe(ProbeVerdict.Contradicted);
    });

    it('accepts a UTF-16 delimited export rather than reading it as binary', async () => {
      const result = await probeContent(SupportedMimetype.Csv, utf16Buffer('a,b\n1,2\n'));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });

    it('accepts UTF-16 plain text rather than reading it as binary', async () => {
      const result = await probeContent(SupportedMimetype.Text, utf16Buffer('hello'));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });

    it('confirms valid json', async () => {
      const result = await probeContent(SupportedMimetype.Json, Buffer.from('{"resources":[]}'));

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('contradicts text that does not parse as json', async () => {
      const result = await probeContent(SupportedMimetype.Json, Buffer.from('not json'));

      expect(result.verdict).toBe(ProbeVerdict.Contradicted);
    });

    it('confirms utf-8 text', async () => {
      const result = await probeContent(SupportedMimetype.Text, Buffer.from('Grüße aus Köln\n'));

      expect(result.verdict).toBe(ProbeVerdict.Confirmed);
    });

    it('contradicts binary content declared as plain text', async () => {
      const result = await probeContent(SupportedMimetype.Text, Buffer.from([0x50, 0x00, 0x4b]));

      expect(result.verdict).toBe(ProbeVerdict.Contradicted);
    });
  });

  describe('when it cannot help', () => {
    it('says nothing about a type it has no probe for', async () => {
      const result = await probeContent(SupportedMimetype.Pdf, Buffer.from('%PDF-1.7'));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });

    it('says nothing without a declared type', async () => {
      const result = await probeContent(undefined, Buffer.from('a,b\n1,2\n'));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });

    it('says nothing for an empty buffer', async () => {
      const result = await probeContent(SupportedMimetype.Json, Buffer.alloc(0));

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });

    it('skips files above the probe limit instead of parsing them', async () => {
      const buffer = Buffer.alloc(MAX_PROBE_BYTES + 1, 0x7b);

      const result = await probeContent(SupportedMimetype.Json, buffer);

      expect(result.verdict).toBe(ProbeVerdict.Unknown);
    });
  });

  describe('isProbeable', () => {
    it('covers the container formats and the ones with no signature', () => {
      expect(isProbeable(SupportedMimetype.MsExcelX)).toBe(true);
      expect(isProbeable(SupportedMimetype.OpendocumentText)).toBe(true);
      expect(isProbeable(SupportedMimetype.Csv)).toBe(true);
      expect(isProbeable(SupportedMimetype.Json)).toBe(true);
      expect(isProbeable(SupportedMimetype.Text)).toBe(true);
    });

    it('excludes types whose signature already settles the question', () => {
      expect(isProbeable(SupportedMimetype.Pdf)).toBe(false);
      expect(isProbeable(SupportedMimetype.Png)).toBe(false);
      expect(isProbeable(undefined)).toBe(false);
    });
  });
});
