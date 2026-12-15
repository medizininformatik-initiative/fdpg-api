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

/** A spreadsheet column name: A, B, ... Z, AA, AB. */
const letter = (index: number): string => {
  let name = '';
  for (let rest = index; rest >= 0; rest = Math.floor(rest / 26) - 1) {
    name = String.fromCharCode(65 + (rest % 26)) + name;
  }
  return name;
};

/** One cell of an OpenDocument row: a value, and how many columns it covers. */
export interface OdsCell {
  text?: string;
  repeat?: number;
  covered?: boolean;
}

/** One row of an OpenDocument sheet: its cells, and how many rows it stands for. */
export interface OdsRow {
  cells: Array<OdsCell | string>;
  repeat?: number;
}

/**
 * A workbook with a header row and data rows, as the marked-file reader reads it.
 *
 * `sparse` leaves out the cells that hold nothing, which is what Excel writes; the reader then has to place a
 * cell by its address rather than by its position in the row.
 */
export const workbookWith = async (
  columns: string[],
  rows: string[][],
  options: { macros?: boolean; inline?: boolean; sparse?: boolean } = {},
): Promise<Buffer> => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('xl/workbook.xml', '<workbook/>');
  if (options.macros) {
    zip.file('xl/vbaProject.bin', Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  }
  const strings: string[] = [];
  const indexOf = (value: string) => {
    const known = strings.indexOf(value);
    if (known >= 0) {
      return known;
    }
    strings.push(value);
    return strings.length - 1;
  };
  const cell = (value: string, column: number, row: number) => {
    if (options.sparse && value === '') {
      return '';
    }
    const address = `${letter(column)}${row}`;
    return options.inline
      ? `<c r="${address}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`
      : `<c r="${address}" t="s"><v>${indexOf(value)}</v></c>`;
  };
  const body = [columns, ...rows]
    .map(
      (values, line) =>
        `<row r="${line + 1}">${values.map((value, column) => cell(value, column, line + 1)).join('')}</row>`,
    )
    .join('');
  zip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${body}</sheetData></worksheet>`);
  if (!options.inline) {
    zip.file(
      'xl/sharedStrings.xml',
      `<sst>${strings.map((value) => `<si><t>${escapeXml(value)}</t></si>`).join('')}</sst>`,
    );
  }
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** An OpenDocument spreadsheet with the parts the marked-file reader reads. */
export const odsWith = async (columns: string[], rows: OdsRow[]): Promise<Buffer> => {
  const zip = new JSZip();
  zip.file('mimetype', SupportedMimetype.OpendocumentSpreadsheet);
  const cellXml = (entry: OdsCell | string) => {
    const { text = '', repeat = 1, covered = false } = typeof entry === 'string' ? { text: entry } : entry;
    const name = covered ? 'table:covered-table-cell' : 'table:table-cell';
    const span = repeat > 1 ? ` table:number-columns-repeated="${repeat}"` : '';
    return text === ''
      ? `<${name}${span}/>`
      : `<${name} office:value-type="string"${span}><text:p>${escapeXml(text)}</text:p></${name}>`;
  };
  const rowXml = (row: OdsRow) => {
    const span = (row.repeat ?? 1) > 1 ? ` table:number-rows-repeated="${row.repeat}"` : '';
    return `<table:table-row${span}>${row.cells.map(cellXml).join('')}</table:table-row>`;
  };
  const header: OdsRow = { cells: columns };
  zip.file(
    'content.xml',
    '<office:document-content><office:body><office:spreadsheet>' +
      `<table:table table:name="Sheet1">${[header, ...rows].map(rowXml).join('')}</table:table>` +
      '</office:spreadsheet></office:body></office:document-content>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** A delimited text file with a header row and data rows. */
export const csvWith = (columns: string[], rows: string[][], delimiter = ','): Buffer =>
  Buffer.from([columns, ...rows].map((values) => values.join(delimiter)).join('\n') + '\n', 'utf-8');
