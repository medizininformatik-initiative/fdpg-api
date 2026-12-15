import * as JSZip from 'jszip';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';

/** The parts of an .xlsx workbook the header reader needs, so the tests need no binary fixture file. */
export const xlsxWith = async (
  columns: string[],
  options: { inline?: boolean; macros?: boolean } = {},
): Promise<Buffer> => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('xl/workbook.xml', '<workbook/>');
  if (options.macros) {
    zip.file('xl/vbaProject.bin', Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  }
  const cells = columns
    .map((column, index) =>
      options.inline
        ? `<c r="${String.fromCharCode(65 + index)}1" t="inlineStr"><is><t>${escapeXml(column)}</t></is></c>`
        : `<c r="${String.fromCharCode(65 + index)}1" t="s"><v>${index}</v></c>`,
    )
    .join('');
  zip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`);
  if (!options.inline) {
    zip.file(
      'xl/sharedStrings.xml',
      `<sst>${columns.map((column) => `<si><t>${escapeXml(column)}</t></si>`).join('')}</sst>`,
    );
  }
  return zip.generateAsync({ type: 'nodebuffer' });
};

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const uploadedFile = (buffer: Buffer, originalname: string, mimetype: SupportedMimetype) =>
  ({ fieldname: 'file', originalname, mimetype, buffer, size: buffer.length }) as Express.Multer.File;
