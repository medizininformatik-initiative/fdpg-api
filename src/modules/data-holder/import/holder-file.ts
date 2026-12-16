import {
  attributeOf,
  chooseDelimiter,
  decodeTextBuffer,
  decodeXml,
  firstSheetPath,
  hasMacros,
  isLegacyWorkbook,
  nextElement,
  normalizeHeading,
  openArchive,
  readBoundedPart,
  readSharedStrings,
  splitLine,
  textsOf,
  withoutBom,
} from 'src/modules/config-template/import/spreadsheet-source';

/**
 * Reads Admin's spreadsheet of data holders (FDPG-26; prototype `/admin/holders`, "Import from a spreadsheet").
 *
 * The first row holds the columns "Name (English)", "Name (German)" and, optionally, "Note"; the German headings
 * "Name (Englisch)", "Name (Deutsch)" and "Notiz" are read as well. Further columns are ignored. Every row below
 * with a name becomes one data holder. A `.xlsx` is read from its first sheet, a `.csv` with the separator that splits
 * the header widest.
 *
 * The file is untrusted, so this reader uses the bounded helpers of the template reader: every part is read through
 * a byte counter and elements are found by position, never by a pattern that could backtrack.
 */

/** The most rows read. Far above any real list: the Health Study Hub names a few hundred organisations. */
export const MAX_HOLDER_ROWS = 2_000;

/** The longest name and note kept, as Admin's own form allows. */
export const MAX_HOLDER_NAME_CHARS = 300;
export const MAX_HOLDER_NOTE_CHARS = 2_000;

/** The most that is read out of the sheet or the shared strings. */
const MAX_SHEET_BYTES = 8_000_000;

/** How far into a row the reader looks for the three columns. */
const MAX_SCAN_COLUMNS = 50;

/** Lines joined into one record while a quoted cell is still open. */
const MAX_JOINED_LINES = 20;

/** The accepted headings of each column, compared with `normalizeHeading`. */
const HEADINGS = {
  en: ['name (english)', 'name (englisch)', 'name en', 'name_en'],
  de: ['name (german)', 'name (deutsch)', 'name de', 'name_de'],
  note: ['note', 'notiz', 'hinweis'],
};

export interface HolderFileRow {
  /** The row number in the file, counted from 1 for the header. */
  line: number;
  en?: string;
  de?: string;
  note?: string;
}

export type HolderFileProblem =
  /** The file is a workbook with macros, an old .xls, or cannot be opened. */
  | 'UNREADABLE'
  /** The first row has neither name column. */
  | 'NO_NAME_COLUMNS';

export interface HolderFileContent {
  /** The header row as read, so a refusal can name what the file has. */
  columns: string[];
  rows: HolderFileRow[];
  /** True when the file holds more rows than were read. */
  truncated: boolean;
  problem?: HolderFileProblem;
}

interface Places {
  en: number;
  de: number;
  note: number;
}

const placeOf = (header: string[], names: string[]): number =>
  header.findIndex((column) => names.includes(normalizeHeading(column)));

const placesOf = (header: string[]): Places => ({
  en: placeOf(header, HEADINGS.en),
  de: placeOf(header, HEADINGS.de),
  note: placeOf(header, HEADINGS.note),
});

const cell = (cells: string[], place: number, limit: number): string | undefined => {
  if (place < 0) {
    return undefined;
  }
  const value = (cells[place] ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
  return value || undefined;
};

const visibleColumns = (header: string[]): string[] =>
  header
    .map((column) => column.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, MAX_SCAN_COLUMNS);

/** Collects the rows below the header. */
class Collector {
  header: string[] | undefined;
  places: Places | undefined;
  rows: HolderFileRow[] = [];
  truncated = false;

  /** False once the reader should stop. */
  take(cells: string[], line: number): boolean {
    if (!this.header) {
      this.header = cells;
      this.places = placesOf(cells);
      return this.places.en >= 0 || this.places.de >= 0;
    }
    const row = {
      line,
      en: cell(cells, this.places.en, MAX_HOLDER_NAME_CHARS),
      de: cell(cells, this.places.de, MAX_HOLDER_NAME_CHARS),
      note: cell(cells, this.places.note, MAX_HOLDER_NOTE_CHARS),
    };
    if (!row.en && !row.de) {
      return true;
    }
    if (this.rows.length >= MAX_HOLDER_ROWS) {
      this.truncated = true;
      return false;
    }
    this.rows.push(row);
    return true;
  }

  result(truncated: boolean): HolderFileContent {
    const columns = visibleColumns(this.header ?? []);
    if (!this.places || (this.places.en < 0 && this.places.de < 0)) {
      return { columns, rows: [], truncated: false, problem: 'NO_NAME_COLUMNS' };
    }
    return { columns, rows: this.rows, truncated: truncated || this.truncated };
  }
}

const lineEnd = (text: string, from: number): number => {
  const newline = text.indexOf('\n', from);
  const carriage = text.indexOf('\r', from);
  if (newline < 0) {
    return carriage < 0 ? text.length : carriage;
  }
  return carriage < 0 ? newline : Math.min(newline, carriage);
};

const quoteOpen = (record: string): boolean => {
  let quotes = 0;
  for (let index = 0; index < record.length; index += 1) {
    if (record[index] === '"') {
      quotes += 1;
    }
  }
  return quotes % 2 === 1;
};

const readDelimitedText = (buffer: Buffer): HolderFileContent => {
  const head = withoutBom(buffer).subarray(0, MAX_SHEET_BYTES);
  const text = decodeTextBuffer(head);
  const collector = new Collector();
  let delimiter = ',';
  let cursor = 0;
  let line = 0;

  const nextRecord = (): string => {
    const end = lineEnd(text, cursor);
    let record = text.slice(cursor, end);
    cursor = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
    line += 1;
    for (let joined = 0; joined < MAX_JOINED_LINES && cursor < text.length && quoteOpen(record); joined += 1) {
      const next = lineEnd(text, cursor);
      record += `\n${text.slice(cursor, next)}`;
      cursor = next + (text[next] === '\r' && text[next + 1] === '\n' ? 2 : 1);
      line += 1;
    }
    return record;
  };

  while (cursor < text.length) {
    const record = nextRecord();
    if (!record.trim()) {
      continue;
    }
    if (!collector.header) {
      delimiter = chooseDelimiter(record);
    }
    if (!collector.take(splitLine(record, delimiter).slice(0, MAX_SCAN_COLUMNS), line)) {
      break;
    }
  }
  return collector.result(buffer.length > head.length);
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

const workbookRow = (rowXml: string, shared: string[]): string[] => {
  const cells: string[] = [];
  let cursor = 0;
  let place = 0;
  while (place < MAX_SCAN_COLUMNS) {
    const element = nextElement(rowXml, cursor, 'c');
    if (!element) {
      break;
    }
    cursor = element.next;
    place = columnOf(attributeOf(element.tag, 'r'), place);
    if (place >= MAX_SCAN_COLUMNS) {
      break;
    }
    const type = attributeOf(element.tag, 't');
    if (type === 'inlineStr') {
      cells[place] = decodeXml(textsOf(element.content, 't'));
    } else {
      const value = nextElement(element.content, 0, 'v')?.content;
      if (value !== undefined) {
        cells[place] = type === 's' ? (shared[Number(value)] ?? '') : decodeXml(value);
      }
    }
    place += 1;
  }
  return Array.from(cells, (value) => value ?? '');
};

const readWorkbook = async (buffer: Buffer): Promise<HolderFileContent> => {
  const zip = await openArchive(buffer);
  if (!zip || (await hasMacros(zip))) {
    return { columns: [], rows: [], truncated: false, problem: 'UNREADABLE' };
  }
  const path = await firstSheetPath(zip);
  const sheet = await readBoundedPart(zip, path ?? /^xl\/worksheets\/sheet\d+\.xml$/, MAX_SHEET_BYTES);
  if (!sheet) {
    return { columns: [], rows: [], truncated: false, problem: 'UNREADABLE' };
  }
  const shared = await readSharedStrings(zip, 99_999, MAX_SHEET_BYTES);
  const collector = new Collector();
  let cursor = 0;
  let line = 0;
  for (;;) {
    const row = nextElement(sheet.text, cursor, 'row');
    if (!row) {
      break;
    }
    cursor = row.next;
    line = Number(attributeOf(row.tag, 'r')) || line + 1;
    if (!row.content.includes('<c')) {
      continue;
    }
    const cells = workbookRow(row.content, shared);
    if (!collector.header && !cells.some((value) => value.trim())) {
      continue;
    }
    if (!collector.take(cells, line)) {
      break;
    }
  }
  return collector.result(sheet.truncated);
};

/** Reads the file. Nothing is refused here: the caller decides what a problem means. */
export const readHolderFile = async (buffer: Buffer): Promise<HolderFileContent> => {
  if (isLegacyWorkbook(buffer)) {
    return { columns: [], rows: [], truncated: false, problem: 'UNREADABLE' };
  }
  // An archive is a workbook whatever its name says; anything else is read as delimited text.
  if (buffer.subarray(0, 2).toString('latin1') === 'PK') {
    try {
      return await readWorkbook(buffer);
    } catch {
      return { columns: [], rows: [], truncated: false, problem: 'UNREADABLE' };
    }
  }
  return readDelimitedText(buffer);
};
