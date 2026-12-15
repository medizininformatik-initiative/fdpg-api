import { BadRequestException } from '@nestjs/common';
import * as JSZip from 'jszip';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';

/**
 * Reads the header row of an uploaded template and says whether it is FDPG's layout.
 *
 * PROVISIONAL: the three column names below are the ones TMF confirmed in writing and stay open until the
 * final ones are named. A file with another layout is the data source's own and is accepted without an error
 * and without a warning, so this reading only sets a flag.
 *
 * The rows themselves are not read here; a researcher's marks are read later.
 *
 * The file is untrusted input. What kind of file it is follows from its content, never from the type the
 * client declared; every part is read through a counter that stops at a fixed number of bytes, and every
 * element is found by position rather than by a pattern that could be made to backtrack. A small archive can
 * therefore neither expand into a large amount of memory nor hold the single thread for long.
 */

/** The columns a template must carry to count as FDPG's layout. Compared without case and surrounding spaces. */
export const FDPG_TEMPLATE_COLUMNS = ['Item', 'Description', 'Needed (x)'] as const;

/** Columns kept from the header row. A wide sheet says nothing more about its layout than its first columns do. */
const MAX_COLUMNS = 50;

/** The most that is read out of one part of a workbook. A header row of names needs a tiny fraction of it. */
const MAX_PART_BYTES = 4_000_000;

/** The most of a header row, or of one line of a text file, that is looked at. */
const MAX_ROW_CHARS = 100_000;

/** Rows without cells skipped while looking for the header row. */
const MAX_ROW_SCANS = 50;

/** The first bytes of the old binary Office format: a .xls, which is never a template. */
const OLE2_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** The UTF-8 byte-order mark, which Excel writes in front of a CSV. */
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const DELIMITERS = [',', ';', '\t', '|'];

export interface TemplateFormat {
  /** The header row as it was read; empty when the file has none that could be read. */
  columns: string[];
  /** True when every column of `FDPG_TEMPLATE_COLUMNS` is in the header row. */
  fdpgFormat: boolean;
}

const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();

/** Splits one delimited line, keeping a delimiter that sits inside a quoted field. */
const splitLine = (line: string, delimiter: string): string[] => {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (character === delimiter && !inQuotes) {
      fields.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  fields.push(current);
  return fields.map((field) => field.trim());
};

const readCsvColumns = (buffer: Buffer): string[] => {
  const withoutBom = buffer.subarray(0, UTF8_BOM.length).equals(UTF8_BOM) ? buffer.subarray(UTF8_BOM.length) : buffer;
  const head = withoutBom.subarray(0, MAX_PART_BYTES);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(head);
  } catch {
    // Not UTF-8: Excel still writes Western European CSV. The bytes map one to one onto the first 256
    // code points, which is enough to recognise column names written in Latin letters.
    text = head.toString('latin1');
  }
  const breakAt = text.search(/\r\n|\n|\r/);
  const firstLine = (breakAt < 0 ? text : text.slice(0, breakAt)).slice(0, MAX_ROW_CHARS);
  if (!firstLine.trim()) {
    return [];
  }
  // A single column is a valid CSV, so the delimiter that yields the most fields wins and a file with none
  // still gives one column.
  const best = DELIMITERS.map((delimiter) => splitLine(firstLine, delimiter)).sort((a, b) => b.length - a.length)[0];
  return best.filter((field) => field.length > 0).slice(0, MAX_COLUMNS);
};

/**
 * One part of the workbook as text, or nothing when it is missing or longer than the reader takes.
 *
 * The size recorded in the archive is written by whoever built it, so it is not trusted: the part is read in
 * pieces and dropped as soon as it passes the limit, which bounds what a compressed part can allocate.
 */
const readPart = (zip: JSZip, name: string | RegExp): Promise<string | undefined> => {
  const entry =
    typeof name === 'string'
      ? zip.file(name)
      : zip.file(name).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))[0];
  if (!entry) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let read = 0;
    let settled = false;
    const stream = entry.nodeStream('nodebuffer');
    const finish = (value: string | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      stream.pause();
      resolve(value);
    };
    stream
      .on('data', (chunk: Buffer) => {
        if (settled) {
          return;
        }
        read += chunk.length;
        if (read > MAX_PART_BYTES) {
          finish(undefined);
          return;
        }
        chunks.push(chunk);
      })
      .on('error', () => finish(undefined))
      .on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
  });
};

const decodeXml = (value: string): string =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');

/** True when the name of an element that starts at `start` is exactly `name`. */
const isElement = (xml: string, start: number, name: string): boolean => {
  const after = xml[start + name.length + 1];
  return after === undefined || after === '>' || after === '/' || /\s/.test(after);
};

interface Element {
  /** Everything between the opening tag and the closing one; empty for an element that closes itself. */
  content: string;
  /** Where the next search starts. */
  next: number;
}

/**
 * The next element of this name, found by position. Elements are located rather than matched, so a part made
 * of unclosed tags costs one pass instead of one pass per tag.
 */
const nextElement = (xml: string, from: number, name: string): Element | undefined => {
  let cursor = from;
  while (cursor < xml.length) {
    const start = xml.indexOf(`<${name}`, cursor);
    if (start < 0) {
      return undefined;
    }
    if (!isElement(xml, start, name)) {
      cursor = start + name.length + 1;
      continue;
    }
    const tagEnd = xml.indexOf('>', start);
    if (tagEnd < 0) {
      return undefined;
    }
    if (xml[tagEnd - 1] === '/') {
      return { content: '', next: tagEnd + 1 };
    }
    const end = xml.indexOf(`</${name}>`, tagEnd);
    if (end < 0) {
      return undefined;
    }
    return { content: xml.slice(tagEnd + 1, end), next: end + name.length + 3 };
  }
  return undefined;
};

/** The opening tag of the next element of this name, with everything up to its closing bracket. */
const nextTag = (xml: string, from: number, name: string): { tag: string; next: number } | undefined => {
  let cursor = from;
  while (cursor < xml.length) {
    const start = xml.indexOf(`<${name}`, cursor);
    if (start < 0) {
      return undefined;
    }
    if (!isElement(xml, start, name)) {
      cursor = start + name.length + 1;
      continue;
    }
    const tagEnd = xml.indexOf('>', start);
    if (tagEnd < 0) {
      return undefined;
    }
    return { tag: xml.slice(start, tagEnd + 1), next: tagEnd + 1 };
  }
  return undefined;
};

/** The texts of every `<t>` element, which is where a cell and a shared string keep their words. */
const textsOf = (xml: string): string => {
  let cursor = 0;
  let text = '';
  for (;;) {
    const element = nextElement(xml, cursor, 't');
    if (!element) {
      return text;
    }
    text += element.content;
    cursor = element.next;
  }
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

/** The texts of the shared-strings table a cell of type `s` points into, up to the index the header row needs. */
const readSharedStrings = async (zip: JSZip, upTo: number): Promise<string[]> => {
  const xml = await readPart(zip, 'xl/sharedStrings.xml');
  if (!xml) {
    return [];
  }
  const items: string[] = [];
  let cursor = 0;
  while (items.length <= upTo) {
    const item = nextElement(xml, cursor, 'si');
    if (!item) {
      break;
    }
    items.push(decodeXml(textsOf(item.content.slice(0, MAX_ROW_CHARS))));
    cursor = item.next;
  }
  return items;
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
    const type = /\bt="([^"]*)"/.exec(opening.tag)?.[1];
    if (type === 'inlineStr') {
      cells.push({ text: decodeXml(textsOf(element.content)) });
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

/**
 * The part of the workbook's first sheet. Sheets are ordered in `workbook.xml` and their parts are named in
 * the order they were created, so a workbook whose sheets were reordered would otherwise be read from the
 * wrong one. Falls back to the lowest-numbered sheet part when the relationships cannot be read.
 */
const firstSheetPath = async (zip: JSZip): Promise<string | undefined> => {
  const [workbook, relationships] = await Promise.all([
    readPart(zip, 'xl/workbook.xml'),
    readPart(zip, 'xl/_rels/workbook.xml.rels'),
  ]);
  if (!workbook || !relationships) {
    return undefined;
  }
  const sheet = nextTag(workbook, workbook.indexOf('<sheets'), 'sheet')?.tag;
  const id = sheet ? /\br:id="([^"]*)"/.exec(sheet)?.[1] : undefined;
  if (!id) {
    return undefined;
  }
  let cursor = 0;
  for (;;) {
    const relationship = nextTag(relationships, cursor, 'Relationship');
    if (!relationship) {
      return undefined;
    }
    cursor = relationship.next;
    if (/\bId="([^"]*)"/.exec(relationship.tag)?.[1] !== id) {
      continue;
    }
    const target = /\bTarget="([^"]*)"/.exec(relationship.tag)?.[1];
    if (!target) {
      return undefined;
    }
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return zip.file(path) ? path : undefined;
  }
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

/**
 * A workbook that carries a VBA project holds macros. This runs on every archive the reader can open, whatever
 * the upload declared and whatever stands in front of the archive, so a macro workbook renamed or sent as a
 * text file is refused as well.
 */
const assertNoMacros = (zip: JSZip): void => {
  if (zip.file(/(^|\/)vbaProject\.bin$/i).length > 0) {
    throw new BadRequestException('A template with macros cannot be uploaded. Save the file without macros.');
  }
};

/**
 * The old binary workbook. Windows gives a .csv and a .xls the same type, so the type alone cannot tell them
 * apart; the file's first bytes can. Exported because the file a researcher uploads is not parsed and still
 * has to refuse a .xls.
 */
export const assertNotLegacyWorkbook = (buffer: Buffer): void => {
  if (buffer.subarray(0, OLE2_SIGNATURE.length).equals(OLE2_SIGNATURE)) {
    throw new BadRequestException('The old .xls format cannot be uploaded. Save the file as .xlsx or .csv.');
  }
};

/**
 * Reads the uploaded template. Refuses a workbook with macros, a workbook sent as a text file and the old
 * .xls format; anything the reader cannot open is accepted with no columns, because an unreadable header says
 * nothing about the layout the data source intended.
 */
export const readTemplateFormat = async (buffer: Buffer, mimetype: string): Promise<TemplateFormat> => {
  let columns: string[] = [];
  assertNotLegacyWorkbook(buffer);
  // An archive is found by its directory, not by its first bytes, so bytes put in front of one hide nothing.
  const zip = await JSZip.loadAsync(buffer).catch(() => undefined);
  const isContainer = zip !== undefined && Object.keys(zip.files).length > 0;
  if (isContainer) {
    assertNoMacros(zip);
    if (mimetype !== SupportedMimetype.MsExcelX) {
      throw new BadRequestException('This file is a workbook, not the type it was uploaded as.');
    }
    columns = await readXlsxColumns(zip).catch(() => []);
  } else if (mimetype !== SupportedMimetype.MsExcelX) {
    columns = readCsvColumns(buffer);
  }
  const present = new Set(columns.map(normalize));
  return { columns, fdpgFormat: FDPG_TEMPLATE_COLUMNS.every((column) => present.has(normalize(column))) };
};
