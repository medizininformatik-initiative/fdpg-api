import * as JSZip from 'jszip';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import {
  attributeOf,
  chooseDelimiter,
  decodeTextBuffer,
  decodeXml,
  firstSheetPath,
  hasMacros,
  isLegacyWorkbook,
  MAX_COLUMNS,
  MAX_HEADER_PART_BYTES,
  MAX_ROW_CHARS,
  nextElement,
  nextTag,
  normalizeHeading,
  openArchive,
  readPart,
  readSharedStrings,
  splitLine,
  textsOf,
  withoutBom,
} from './spreadsheet-source';

/**
 * Reads the header row of an uploaded template and says whether it is FDPG's layout.
 *
 * PROVISIONAL: the three column names below are the ones TMF confirmed in writing and stay open until the
 * final ones are named. A file with another layout is the data source's own and is accepted without an error
 * and without a warning, so this reading only sets a flag.
 *
 * The rows themselves are not read here; a researcher's marks are read by `marked-file.ts`.
 */

/** The columns a template must carry to count as FDPG's layout. Compared without case and surrounding spaces. */
export const FDPG_TEMPLATE_COLUMNS = ['Item', 'Description', 'Needed (x)'] as const;

/** Rows without cells skipped while looking for the header row. */
const MAX_ROW_SCANS = 50;

export interface TemplateFormat {
  /** The header row as it was read; empty when the file has none that could be read. */
  columns: string[];
  /** True when every column of `FDPG_TEMPLATE_COLUMNS` is in the header row. */
  fdpgFormat: boolean;
}

export const readCsvColumns = (buffer: Buffer): string[] => {
  const head = withoutBom(buffer).subarray(0, MAX_HEADER_PART_BYTES);
  const text = decodeTextBuffer(head);
  const breakAt = text.search(/\r\n|\n|\r/);
  const firstLine = (breakAt < 0 ? text : text.slice(0, breakAt)).slice(0, MAX_ROW_CHARS);
  if (!firstLine.trim()) {
    return [];
  }
  return splitLine(firstLine, chooseDelimiter(firstLine))
    .filter((field) => field.length > 0)
    .slice(0, MAX_COLUMNS);
};

/** The contents of the first row that holds cells. Found by position, so a long sheet costs one pass. */
const firstRowOf = (xml: string): string | undefined => {
  let cursor = 0;
  for (let scan = 0; scan < MAX_ROW_SCANS; scan += 1) {
    const row = nextElement(xml, cursor, 'row');
    if (!row) {
      return undefined;
    }
    cursor = row.next;
    const content = row.content.slice(0, MAX_ROW_CHARS);
    if (content.includes('<c')) {
      return content;
    }
  }
  return undefined;
};

interface HeaderCell {
  /** The index into the shared-strings table, for a cell that points into it. */
  sharedIndex?: number;
  /** The text the cell carries itself. */
  text?: string;
}

const headerCells = (rowXml: string): HeaderCell[] => {
  const cells: HeaderCell[] = [];
  let cursor = 0;
  while (cells.length < MAX_COLUMNS) {
    const opening = nextTag(rowXml, cursor, 'c');
    if (!opening) {
      return cells;
    }
    const element = nextElement(rowXml, cursor, 'c');
    if (!element) {
      return cells;
    }
    cursor = element.next;
    const type = attributeOf(opening.tag, 't');
    if (type === 'inlineStr') {
      cells.push({ text: decodeXml(textsOf(element.content, 't')) });
      continue;
    }
    const value = nextElement(element.content, 0, 'v')?.content;
    if (value === undefined) {
      continue;
    }
    cells.push(type === 's' ? { sharedIndex: Number(value) } : { text: decodeXml(value) });
  }
  return cells;
};

const readXlsxColumns = async (zip: JSZip): Promise<string[]> => {
  const path = await firstSheetPath(zip);
  const sheet = await readPart(zip, path ?? /^xl\/worksheets\/sheet\d+\.xml$/);
  const rowXml = sheet ? firstRowOf(sheet) : undefined;
  if (!rowXml) {
    return [];
  }
  const cells = headerCells(rowXml);
  const highestShared = Math.max(
    -1,
    ...cells.map((cell) => (Number.isInteger(cell.sharedIndex) ? (cell.sharedIndex as number) : -1)),
  );
  const shared = highestShared >= 0 ? await readSharedStrings(zip, highestShared) : [];
  return cells
    .map((cell) => (cell.sharedIndex === undefined ? (cell.text ?? '') : (shared[cell.sharedIndex] ?? '')))
    .map((column) => column.trim())
    .filter(Boolean)
    .slice(0, MAX_COLUMNS);
};

/** A refusal with a code, so the web app can say which check turned the file away (S11). */
const refuse = (code: BadRequestError, constraint: string, message: string): never => {
  throw new ValidationException([new ValidationErrorInfo({ constraint, message, property: 'file', code })]);
};

/**
 * A workbook that carries a VBA project holds macros. This runs on every archive the reader can open, whatever
 * the upload declared and whatever stands in front of the archive, so a macro workbook renamed or sent as a
 * text file is refused as well.
 */
const assertNoMacros = (zip: JSZip): void => {
  if (hasMacros(zip)) {
    refuse(
      BadRequestError.VariableFileHasMacros,
      'noMacros',
      'A template with macros cannot be uploaded. Save the file without macros.',
    );
  }
};

/**
 * The old binary workbook, refused by its first bytes. Exported because the file a researcher uploads has to
 * refuse a .xls as well.
 */
export const assertNotLegacyWorkbook = (buffer: Buffer): void => {
  if (isLegacyWorkbook(buffer)) {
    refuse(
      BadRequestError.UploadLegacyWorkbook,
      'noLegacyWorkbook',
      'The old .xls format cannot be uploaded. Save the file as .xlsx or .csv.',
    );
  }
};

/** True when a header row carries every column of FDPG's layout. Extra columns change nothing. */
export const isFdpgFormat = (columns: string[]): boolean => {
  const present = new Set(columns.map(normalizeHeading));
  return FDPG_TEMPLATE_COLUMNS.every((column) => present.has(normalizeHeading(column)));
};

/**
 * Reads the uploaded template. Refuses a workbook with macros, a workbook sent as a text file and the old
 * .xls format; anything the reader cannot open is accepted with no columns, because an unreadable header says
 * nothing about the layout the data source intended.
 */
export const readTemplateFormat = async (buffer: Buffer, mimetype: string): Promise<TemplateFormat> => {
  let columns: string[] = [];
  assertNotLegacyWorkbook(buffer);
  const zip = await openArchive(buffer);
  if (zip) {
    assertNoMacros(zip);
    if (mimetype !== SupportedMimetype.MsExcelX) {
      refuse(
        BadRequestError.UploadContentTypeMismatch,
        'workbookAsText',
        'This file is a workbook, not the type it was uploaded as.',
      );
    }
    columns = await readXlsxColumns(zip).catch(() => []);
  } else if (mimetype !== SupportedMimetype.MsExcelX) {
    columns = readCsvColumns(buffer);
  }
  return { columns, fdpgFormat: isFdpgFormat(columns) };
};
