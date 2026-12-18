import { BadRequestException } from '@nestjs/common';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import * as JSZip from 'jszip';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { FDPG_TEMPLATE_COLUMNS, readTemplateFormat } from '../import/template-format';
import { xlsxWith } from './template-fixture';

const csv = (text: string) => Buffer.from(text, 'utf-8');
const readCsv = (text: string) => readTemplateFormat(csv(text), SupportedMimetype.Csv);

/** Rewrites every recorded uncompressed size in the archive to a small number, as a crafted file would. */
const understate = (archive: Buffer): void => {
  for (let index = 0; index + 4 <= archive.length; index += 1) {
    const signature = archive.readUInt32LE(index);
    if (signature === 0x04034b50) {
      archive.writeUInt32LE(100, index + 22);
    }
    if (signature === 0x02014b50) {
      archive.writeUInt32LE(100, index + 24);
    }
  }
};

describe('readTemplateFormat', () => {
  describe('a delimited text file', () => {
    it("reads the header row and recognises FDPG's columns", async () => {
      await expect(readCsv('Item,Description,Needed (x)\nAge,Years,x\n')).resolves.toEqual({
        columns: ['Item', 'Description', 'Needed (x)'],
        fdpgFormat: true,
      });
    });

    it('takes the delimiter that splits the header into the most fields', async () => {
      const { columns } = await readCsv('Item;Description;Needed (x);Note\n');
      expect(columns).toEqual(['Item', 'Description', 'Needed (x)', 'Note']);
    });

    it('keeps a delimiter inside a quoted column name', async () => {
      const { columns } = await readCsv('"Item, long",Description,Needed (x)\n');
      expect(columns).toEqual(['Item, long', 'Description', 'Needed (x)']);
    });

    it('ignores case, surrounding spaces and a byte-order mark', async () => {
      const { fdpgFormat } = await readCsv('﻿  item , DESCRIPTION ,needed (x)\n');
      expect(fdpgFormat).toBe(true);
    });

    it("calls another layout the data source's own, without an error", async () => {
      await expect(readCsv('Variable;Comment\n1;2\n')).resolves.toEqual({
        columns: ['Variable', 'Comment'],
        fdpgFormat: false,
      });
    });

    it('reads a file that is not UTF-8 as Western European text', async () => {
      const latin1 = Buffer.from('Item,Description,Needed (x),Erluäterung\n', 'latin1');
      const { columns, fdpgFormat } = await readTemplateFormat(latin1, SupportedMimetype.Csv);
      expect([columns.length, fdpgFormat]).toEqual([4, true]);
    });

    it('has no columns for an empty file', async () => {
      await expect(readCsv('\n\n')).resolves.toEqual({ columns: [], fdpgFormat: false });
    });
  });

  describe('a workbook', () => {
    it('reads the first row through the shared strings table', async () => {
      const buffer = await xlsxWith([...FDPG_TEMPLATE_COLUMNS, 'Note']);
      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: ['Item', 'Description', 'Needed (x)', 'Note'],
        fdpgFormat: true,
      });
    });

    it('reads inline strings as well', async () => {
      const buffer = await xlsxWith(['Item', 'Description', 'Needed (x)'], { inline: true });
      const { fdpgFormat } = await readTemplateFormat(buffer, SupportedMimetype.MsExcelX);
      expect(fdpgFormat).toBe(true);
    });

    it('refuses a workbook that carries macros', async () => {
      const buffer = await xlsxWith(['Item'], { macros: true });
      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelX)).rejects.toThrow(BadRequestException);
    });

    it('accepts a container it cannot open, with no columns', async () => {
      const buffer = Buffer.from('not a zip');
      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: [],
        fdpgFormat: false,
      });
    });

    // Windows gives a .csv and a .xls the same type, so the old binary workbook has to be refused by its
    // own first bytes.
    it('refuses the old .xls format, whatever it was uploaded as', async () => {
      const xls = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);

      await expect(readTemplateFormat(xls, SupportedMimetype.MsExcelLegacy)).rejects.toThrow(BadRequestException);
      await expect(readTemplateFormat(xls, SupportedMimetype.Csv)).rejects.toThrow(BadRequestException);
    });

    it("takes a text file that Windows declared as Excel's own type", async () => {
      const buffer = Buffer.from('Item,Description,Needed (x)\nAge,Age at inclusion,\n');

      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelLegacy)).resolves.toEqual({
        columns: [...FDPG_TEMPLATE_COLUMNS],
        fdpgFormat: true,
      });
    });

    it('refuses a workbook with macros that was uploaded as a text file', async () => {
      const buffer = await xlsxWith(['Item'], { macros: true });
      await expect(readTemplateFormat(buffer, SupportedMimetype.Csv)).rejects.toThrow(BadRequestException);
    });

    it('refuses a workbook that was uploaded as a text file', async () => {
      const buffer = await xlsxWith([...FDPG_TEMPLATE_COLUMNS]);
      await expect(readTemplateFormat(buffer, SupportedMimetype.Csv)).rejects.toThrow(BadRequestException);
    });

    // An archive is located by the directory at its end, so bytes in front of it hide nothing: the reader
    // must still find the macros.
    it('refuses a macro workbook with a text line written in front of it', async () => {
      const workbook = await xlsxWith(['Item'], { macros: true });
      const disguised = Buffer.concat([Buffer.from('Item,Description,Needed (x)\n'), workbook]);

      await expect(readTemplateFormat(disguised, SupportedMimetype.Csv)).rejects.toThrow(BadRequestException);
    });

    it('gives each refusal a code of its own (S11)', async () => {
      const codeOf = (promise: Promise<unknown>) =>
        promise.then(
          () => undefined,
          (error: ValidationException) => error.validationErrors?.[0]?.code,
        );
      const macros = await xlsxWith(['Item'], { macros: true });
      const workbook = await xlsxWith([...FDPG_TEMPLATE_COLUMNS]);
      const xls = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);

      expect(await codeOf(readTemplateFormat(macros, SupportedMimetype.MsExcelX))).toBe(
        BadRequestError.VariableFileHasMacros,
      );
      expect(await codeOf(readTemplateFormat(workbook, SupportedMimetype.Csv))).toBe(
        BadRequestError.UploadContentTypeMismatch,
      );
      expect(await codeOf(readTemplateFormat(xls, SupportedMimetype.Csv))).toBe(BadRequestError.UploadLegacyWorkbook);
    });

    it('reads the sheet the workbook names first, not the lowest-numbered part', async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<Types/>');
      zip.file(
        'xl/workbook.xml',
        '<workbook><sheets><sheet name="Variables" sheetId="2" r:id="rId7"/></sheets></workbook>',
      );
      zip.file(
        'xl/_rels/workbook.xml.rels',
        '<Relationships><Relationship Id="rId9" Target="worksheets/sheet1.xml"/>' +
          '<Relationship Id="rId7" Target="worksheets/sheet2.xml"/></Relationships>',
      );
      zip.file(
        'xl/worksheets/sheet1.xml',
        '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Notes</t></is></c></row></sheetData></worksheet>',
      );
      zip.file(
        'xl/worksheets/sheet2.xml',
        '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c></row></sheetData></worksheet>',
      );
      const buffer = await zip.generateAsync({ type: 'nodebuffer' });

      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: ['Item'],
        fdpgFormat: false,
      });
    });

    it('looks past rows that hold no cells', async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<Types/>');
      zip.file(
        'xl/worksheets/sheet1.xml',
        '<worksheet><sheetData><row r="1"></row><row r="2"><c r="A2" t="inlineStr"><is><t>Item</t></is></c>' +
          '</row></sheetData></worksheet>',
      );
      const buffer = await zip.generateAsync({ type: 'nodebuffer' });

      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: ['Item'],
        fdpgFormat: false,
      });
    });

    // The size an archive records for a part is written by whoever built it, so a part that passes the
    // recorded limit must still be dropped once the bytes themselves pass it.
    it('does not unpack a part whose recorded size understates it', async () => {
      const oversized = async () => {
        const zip = new JSZip();
        zip.file('[Content_Types].xml', '<Types/>');
        zip.file(
          'xl/worksheets/sheet1.xml',
          `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c></row>${'<!-- '.padEnd(
            8_000_000,
            'x',
          )} --></sheetData></worksheet>`,
        );
        return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      };
      const honest = await oversized();
      const crafted = await oversized();
      understate(crafted);

      // The honest archive is already refused by its recorded size; the crafted one has to be caught while
      // it is being read.
      await expect(readTemplateFormat(honest, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: [],
        fdpgFormat: false,
      });
      await expect(readTemplateFormat(crafted, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: [],
        fdpgFormat: false,
      });
    });

    it('does not unpack a part that is far larger than a header row', async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<Types/>');
      zip.file(
        'xl/worksheets/sheet1.xml',
        `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c></row>${'<!-- '.padEnd(
          8_000_000,
          'x',
        )} --></sheetData></worksheet>`,
      );
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      expect(buffer.length).toBeLessThan(200_000);
      await expect(readTemplateFormat(buffer, SupportedMimetype.MsExcelX)).resolves.toEqual({
        columns: [],
        fdpgFormat: false,
      });
    });
  });
});
