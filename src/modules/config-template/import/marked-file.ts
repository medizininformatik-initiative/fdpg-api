import * as JSZip from 'jszip';
import {
  attributeOf,
  chooseDelimiter,
  decodeTextBuffer,
  decodeXml,
  Element,
  firstSheetPath,
  hasMacros,
  MAX_COLUMNS,
  nextElement,
  nextTag,
  normalizeHeading,
  openArchive,
  readBoundedPart,
  readSharedStrings,
  splitLine,
  textsOf,
  withoutBom,
} from './spreadsheet-source';
import { FDPG_TEMPLATE_COLUMNS } from './template-format';

/**
 * Reads the file a researcher marked: its header row, how many rows carry a mark, and the rows themselves.
 *
 * The three formats page 3 accepts are read: `.xlsx` and `.ods` are archives, a delimited text file is read as
 * text. What a file is follows from its content, so a workbook renamed to `.csv` is still read as a workbook.
 *
 * Every limit below exists because the file is untrusted. A part is read through a byte counter rather than
 * through the size the archive records for it, every element is found by position rather than by a pattern
 * that could be made to backtrack, and the number of rows read is capped, so a sheet of a million rows costs
 * one bounded pass. A file that holds more than the reader looked at comes back with `truncated`.
 */

/** The most that is read out of the sheet, the shared strings or the OpenDocument content. */
const MAX_SHEET_BYTES = 8_000_000;

/** Rows looked at. Five hundred times the size of the pilot's template, so no real file meets it. */
const MAX_ROW_SCANS = 50_000;

/** Marked rows kept with the application. The count above them is the full one. */
export const MAX_MARKED_ROWS_KEPT = 2_000;

/**
 * Characters kept over all marked rows together.
 *
 * The row cap alone bounds how many rows are kept, not how large they are, and the rows sit on an application
 * document that also holds its history and may hold several data sources inside one 16 MB limit.
 */
export const MAX_MARKED_CHARS = 400_000;

/** How far into a row the reader looks for the three columns. The cap on what is kept is far lower. */
const MAX_SCAN_COLUMNS = 1_000;

/** Lines joined into one record while a quoted cell is still open. */
const MAX_JOINED_LINES = 100;

/** Entries of the shared-strings table resolved. A cell pointing past it is read as empty. */
const MAX_SHARED_STRINGS = 100_000;

/** Characters kept of one cell of a marked row. */
const MAX_CELL_CHARS = 200;

/** One row of the file that carries a mark. */
export interface MarkedRow {
  item: string;
  description: string;
}

export interface MarkedFileContent {
  /** The header row as it was read; empty when the file has none the reader could find. */
  columns: string[];
  /** How many rows carry a mark, over the whole part of the file that was read. */
  markedCount: number;
  /** The first marked rows, at most `MAX_MARKED_ROWS_KEPT` of them. */
  markedRows: MarkedRow[];
  /** True when the file holds more than the reader looked at, so the count is a lower bound. */
  truncated: boolean;
  /** True when the file is an archive that carries a VBA project. */
  macros: boolean;
}

/** Where the three columns the reader needs sit in the header row. */
interface ColumnPlaces {
  item: number;
  description: number;
  needed: number;
}

const EMPTY: MarkedFileContent = { columns: [], markedCount: 0, markedRows: [], truncated: false, macros: false };

const [ITEM_COLUMN, DESCRIPTION_COLUMN, NEEDED_COLUMN] = FDPG_TEMPLATE_COLUMNS;

const placeOf = (header: string[], name: string): number =>
  header.findIndex((column) => normalizeHeading(column) === normalizeHeading(name));

const placesOf = (header: string[]): ColumnPlaces => ({
  item: placeOf(header, ITEM_COLUMN),
  description: placeOf(header, DESCRIPTION_COLUMN),
  needed: placeOf(header, NEEDED_COLUMN),
});

/** A mark is any cell of the marked column that holds something. What researchers write in it varies. */
const isMarked = (value: string | undefined): boolean => (value ?? '').trim().length > 0;

/**
 * One cell as a marked row keeps it. A cell written with a line break in it is one value, so its runs of
 * whitespace become single spaces; the stored file keeps the cell as the researcher wrote it.
 */
const cellAt = (row: string[], place: number): string =>
  place < 0 ? '' : (row[place] ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CELL_CHARS);

/** Collects marked rows while both caps allow and counts every one of them. */
class MarkedRows {
  readonly rows: MarkedRow[] = [];
  count = 0;
  private chars = 0;

  add(row: string[], places: ColumnPlaces, times = 1): void {
    this.count += times;
    for (let repeat = 0; repeat < times; repeat += 1) {
      if (this.rows.length >= MAX_MARKED_ROWS_KEPT || this.chars >= MAX_MARKED_CHARS) {
        return;
      }
      const kept = { item: cellAt(row, places.item), description: cellAt(row, places.description) };
      this.chars += kept.item.length + kept.description.length;
      this.rows.push(kept);
    }
  }
}

/** The header row as it is reported and compared: one line per name, however the file wrote it. */
const visibleColumns = (header: string[]): string[] =>
  header
    .map((column) => column.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, MAX_COLUMNS);

/**
 * How far a data row has to be read: up to the last of the three columns, and no further. Zero when the file
 * has no marked column at all, because then no row of it can carry a mark.
 */
const scanWidth = (places: ColumnPlaces): number =>
  places.needed < 0 ? 0 : Math.min(Math.max(places.item, places.description, places.needed) + 1, MAX_SCAN_COLUMNS);

/** True while a record ends inside a quoted cell, so the line that follows belongs to it. */
const quoteOpen = (record: string): boolean => {
  let quotes = 0;
  for (let index = 0; index < record.length; index += 1) {
    if (record[index] === '"') {
      quotes += 1;
    }
  }
  return quotes % 2 === 1;
};

/**
 * Where the line that starts at `from` ends, or the end of the text.
 *
 * Found by searching forward from a position rather than by matching what is left of the text, because a
 * pattern over the rest of a long file would copy that rest once for every line of it.
 */
const lineEnd = (text: string, from: number): number => {
  const newline = text.indexOf('\n', from);
  const carriage = text.indexOf('\r', from);
  if (newline < 0) {
    return carriage < 0 ? text.length : carriage;
  }
  return carriage < 0 ? newline : Math.min(newline, carriage);
};

/**
 * A delimited text file: the first record that holds something is the header, every further record is a row.
 *
 * A record is not always a line. Excel writes a cell containing a line break as a quoted field spanning
 * several lines, so a record that ends inside a quoted cell takes the lines that follow with it; without that,
 * the row is split in two and its mark lands on the half that has no item.
 */
const readDelimitedText = (buffer: Buffer): MarkedFileContent => {
  const head = withoutBom(buffer).subarray(0, MAX_SHEET_BYTES);
  const text = decodeTextBuffer(head);
  let truncated = buffer.length > head.length;
  let header: string[] | undefined;
  let places: ColumnPlaces | undefined;
  let width = MAX_SCAN_COLUMNS;
  let delimiter = ',';
  const marked = new MarkedRows();
  let scans = 0;
  let cursor = 0;

  /** The next record, with the lines a quoted cell holds open joined onto it. */
  const nextRecord = (): string => {
    const end = lineEnd(text, cursor);
    let record = text.slice(cursor, end);
    cursor = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
    for (let joined = 0; joined < MAX_JOINED_LINES && cursor < text.length && quoteOpen(record); joined += 1) {
      const next = lineEnd(text, cursor);
      record += `\n${text.slice(cursor, next)}`;
      cursor = next + (text[next] === '\r' && text[next + 1] === '\n' ? 2 : 1);
    }
    return record;
  };

  while (cursor < text.length) {
    const record = nextRecord();
    if (!record.trim()) {
      continue;
    }
    if (!header) {
      delimiter = chooseDelimiter(record);
      header = splitLine(record, delimiter).slice(0, MAX_SCAN_COLUMNS);
      places = placesOf(header);
      width = scanWidth(places);
      if (width === 0) {
        break;
      }
      continue;
    }
    scans += 1;
    if (scans > MAX_ROW_SCANS) {
      truncated = true;
      break;
    }
    const fields = splitLine(record, delimiter);
    if (isMarked(fields[places!.needed])) {
      marked.add(fields, places!);
    }
  }

  return {
    columns: visibleColumns(header ?? []),
    markedCount: marked.count,
    markedRows: marked.rows,
    truncated,
    macros: false,
  };
};

/** The column a cell sits in, read from its address: `C7` is the third column. */
const columnOf = (reference: string | undefined, fallback: number): number => {
  if (!reference) {
    return fallback;
  }
  let index = 0;
  for (const character of reference) {
    const letter = character.toUpperCase().charCodeAt(0) - 64;
    if (letter < 1 || letter > 26) {
      break;
    }
    index = index * 26 + letter;
  }
  return index > 0 ? index - 1 : fallback;
};

/** The cells of one row of a workbook, placed by their address so a sheet with gaps keeps its columns. */
const workbookRow = (rowXml: string, shared: string[], width: number): string[] => {
  const cells: string[] = [];
  let cursor = 0;
  let place = 0;
  while (place < width) {
    const cell = nextElement(rowXml, cursor, 'c');
    if (!cell) {
      break;
    }
    cursor = cell.next;
    place = columnOf(attributeOf(cell.tag, 'r'), place);
    if (place >= width) {
      break;
    }
    const type = attributeOf(cell.tag, 't');
    if (type === 'inlineStr') {
      cells[place] = decodeXml(textsOf(cell.content, 't'));
    } else {
      const value = nextElement(cell.content, 0, 'v')?.content;
      if (value !== undefined) {
        cells[place] = type === 's' ? (shared[Number(value)] ?? '') : decodeXml(value);
      }
    }
    place += 1;
  }
  return Array.from(cells, (cell) => cell ?? '');
};

const readWorkbook = async (zip: JSZip): Promise<MarkedFileContent> => {
  const path = await firstSheetPath(zip);
  const sheet = await readBoundedPart(zip, path ?? /^xl\/worksheets\/sheet\d+\.xml$/, MAX_SHEET_BYTES);
  if (!sheet) {
    return EMPTY;
  }
  const shared = await readSharedStrings(zip, MAX_SHARED_STRINGS - 1, MAX_SHEET_BYTES);
  let truncated = sheet.truncated;
  let header: string[] | undefined;
  let places: ColumnPlaces | undefined;
  let width = MAX_SCAN_COLUMNS;
  const marked = new MarkedRows();
  let scans = 0;
  let cursor = 0;

  for (;;) {
    const row = nextElement(sheet.text, cursor, 'row');
    if (!row) {
      break;
    }
    cursor = row.next;
    if (!row.content.includes('<c')) {
      continue;
    }
    const cells = workbookRow(row.content, shared, width);
    if (!header) {
      header = cells;
      places = placesOf(header);
      width = scanWidth(places);
      if (width === 0) {
        break;
      }
      continue;
    }
    scans += 1;
    if (scans > MAX_ROW_SCANS) {
      truncated = true;
      break;
    }
    if (isMarked(cells[places!.needed])) {
      marked.add(cells, places!);
    }
  }

  return {
    columns: visibleColumns(header ?? []),
    markedCount: marked.count,
    markedRows: marked.rows,
    truncated,
    macros: false,
  };
};

const ODS_CELLS = ['table:table-cell', 'table:covered-table-cell'];

/**
 * The next cell of an OpenDocument row, whether it holds a value or is covered by a merged one. The row is
 * walked once for both names, so a row of many cells costs one pass rather than one pass per name.
 */
const nextOdsCell = (rowXml: string, from: number): Element | undefined => {
  let cursor = from;
  while (cursor < rowXml.length) {
    const start = rowXml.indexOf('<table:', cursor);
    if (start < 0) {
      return undefined;
    }
    const name = ODS_CELLS.find((candidate) => rowXml.startsWith(candidate, start + 1));
    if (!name) {
      cursor = start + 1;
      continue;
    }
    return nextElement(rowXml, start, name);
  }
  return undefined;
};

/** How often an element repeats itself. OpenDocument writes runs of equal cells and rows this way. */
const repeatOf = (tag: string, attribute: string): number => {
  const repeat = Number(attributeOf(tag, attribute));
  return Number.isInteger(repeat) && repeat > 0 ? repeat : 1;
};

/**
 * The cells of one OpenDocument row. A run of equal cells is written once with the number of columns it
 * covers, so a file read without that attribute has every column after the first run in the wrong place.
 */
const odsRow = (rowXml: string, width: number): string[] => {
  const cells: string[] = [];
  let cursor = 0;
  let place = 0;
  while (place < width) {
    const cell = nextOdsCell(rowXml, cursor);
    if (!cell) {
      break;
    }
    cursor = cell.next;
    const text = decodeXml(textsOf(cell.content, 'text:p')) || (attributeOf(cell.tag, 'office:value') ?? '');
    const repeat = Math.min(repeatOf(cell.tag, 'table:number-columns-repeated'), width - place);
    for (let step = 0; step < repeat; step += 1) {
      cells[place + step] = text;
    }
    place += repeat;
  }
  return Array.from(cells, (cell) => cell ?? '');
};

const readOpenDocument = (content: string, contentTruncated: boolean): MarkedFileContent => {
  const start = nextTag(content, 0, 'table:table')?.next ?? 0;
  const end = content.indexOf('</table:table>', start);
  const body = end < 0 ? content.slice(start) : content.slice(start, end);
  let truncated = contentTruncated;
  let header: string[] | undefined;
  let places: ColumnPlaces | undefined;
  let width = MAX_SCAN_COLUMNS;
  const marked = new MarkedRows();
  let scans = 0;
  let cursor = 0;

  for (;;) {
    const row = nextElement(body, cursor, 'table:table-row');
    if (!row) {
      break;
    }
    cursor = row.next;
    const cells = odsRow(row.content, width);
    if (!cells.some((cell) => cell.trim())) {
      continue;
    }
    if (!header) {
      header = cells;
      places = placesOf(header);
      width = scanWidth(places);
      if (width === 0) {
        break;
      }
      continue;
    }
    const repeat = repeatOf(row.tag, 'table:number-rows-repeated');
    const budget = Math.min(repeat, MAX_ROW_SCANS - scans);
    scans += budget;
    if (budget < repeat || scans >= MAX_ROW_SCANS) {
      truncated = true;
    }
    if (budget > 0 && isMarked(cells[places!.needed])) {
      marked.add(cells, places!, budget);
    }
    if (scans >= MAX_ROW_SCANS) {
      break;
    }
  }

  return {
    columns: visibleColumns(header ?? []),
    markedCount: marked.count,
    markedRows: marked.rows,
    truncated,
    macros: false,
  };
};

/**
 * Reads the marked file. Nothing is refused here: a file the reader cannot open comes back with no columns and
 * no marks, and the caller decides what that means.
 */
export const readMarkedFile = async (buffer: Buffer): Promise<MarkedFileContent> => {
  const zip = await openArchive(buffer);
  if (!zip) {
    return readDelimitedText(buffer);
  }
  if (await hasMacros(zip)) {
    return { ...EMPTY, macros: true };
  }
  try {
    const content = await readBoundedPart(zip, 'content.xml', MAX_SHEET_BYTES);
    return content ? readOpenDocument(content.text, content.truncated) : await readWorkbook(zip);
  } catch {
    return EMPTY;
  }
};
