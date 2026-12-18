import * as JSZip from 'jszip';

/**
 * The pieces an uploaded spreadsheet is read from, shared by the template's header reader and the reader of a
 * researcher's marked file.
 *
 * An uploaded file is untrusted input. What kind of file it is follows from its content, never from the type
 * the client declared; every part is read through a counter that stops at a fixed number of bytes, and every
 * element is found by position rather than by a pattern that could be made to backtrack. A small archive can
 * therefore neither expand into a large amount of memory nor hold the single thread for long.
 */

/** The first bytes of the old binary Office format: a .xls, which is never a template. */
const OLE2_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** The UTF-8 byte-order mark, which Excel writes in front of a CSV. */
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** The separators a delimited text file is tried with. The one that splits the header widest wins. */
export const DELIMITERS = [',', ';', '\t', '|'];

/** Columns kept from a header row. A wide sheet says nothing more about its layout than its first columns do. */
export const MAX_COLUMNS = 50;

/** The most that is read out of one part of a workbook when only the header row is wanted. */
export const MAX_HEADER_PART_BYTES = 4_000_000;

/** The most of a header row, or of one line of a text file, that is looked at. */
export const MAX_ROW_CHARS = 100_000;

/** Names are compared with their surrounding and repeated whitespace removed and their case ignored. */
export const normalizeHeading = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();

/** Splits one delimited line, keeping a delimiter that sits inside a quoted field. */
export const splitLine = (line: string, delimiter: string): string[] => {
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

/** The delimiter that splits this line into the most fields. A file with none still gives one column. */
export const chooseDelimiter = (line: string): string =>
  DELIMITERS.map((delimiter) => ({ delimiter, fields: splitLine(line, delimiter).length })).sort(
    (a, b) => b.fields - a.fields,
  )[0].delimiter;

/** Drops the byte-order mark Excel writes in front of a CSV. */
export const withoutBom = (buffer: Buffer): Buffer =>
  buffer.subarray(0, UTF8_BOM.length).equals(UTF8_BOM) ? buffer.subarray(UTF8_BOM.length) : buffer;

/**
 * Bytes as text. Excel still writes Western European CSV, whose bytes map one to one onto the first 256 code
 * points; that is enough to recognise names written in Latin letters.
 */
export const decodeTextBuffer = (buffer: Buffer): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return buffer.toString('latin1');
  }
};

/** Everything a text file holds up to the reader's limit, and whether there was more of it. */
export interface BoundedText {
  text: string;
  /** True when the reader stopped before the end, so what follows was not looked at. */
  truncated: boolean;
}

/**
 * One part of an archive as text, read through a counter.
 *
 * The size recorded in the archive is written by whoever built it, so it is not trusted: the part is read in
 * pieces and the reader stops as soon as it has the limit, which bounds what a compressed part can allocate.
 */
export const readBoundedPart = (zip: JSZip, name: string | RegExp, limit: number): Promise<BoundedText | undefined> => {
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
    const finish = (value: BoundedText | undefined) => {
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
        chunks.push(chunk);
        if (read > limit) {
          finish({ text: Buffer.concat(chunks).subarray(0, limit).toString('utf8'), truncated: true });
        }
      })
      .on('error', () => finish(undefined))
      .on('end', () => finish({ text: Buffer.concat(chunks).toString('utf8'), truncated: false }));
  });
};

/** One part of an archive, or nothing when it is missing or longer than the reader takes. */
export const readPart = async (
  zip: JSZip,
  name: string | RegExp,
  limit = MAX_HEADER_PART_BYTES,
): Promise<string | undefined> => {
  const part = await readBoundedPart(zip, name, limit);
  return part && !part.truncated ? part.text : undefined;
};

export const decodeXml = (value: string): string =>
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

export interface Element {
  /** Everything between the opening tag and the closing one; empty for an element that closes itself. */
  content: string;
  /** The opening tag with everything up to its closing bracket. */
  tag: string;
  /** Where the next search starts. */
  next: number;
}

/**
 * The next element of this name, found by position. Elements are located rather than matched, so a part made
 * of unclosed tags costs one pass instead of one pass per tag.
 */
export const nextElement = (xml: string, from: number, name: string): Element | undefined => {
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
    const tag = xml.slice(start, tagEnd + 1);
    if (xml[tagEnd - 1] === '/') {
      return { content: '', tag, next: tagEnd + 1 };
    }
    const end = xml.indexOf(`</${name}>`, tagEnd);
    if (end < 0) {
      return undefined;
    }
    return { content: xml.slice(tagEnd + 1, end), tag, next: end + name.length + 3 };
  }
  return undefined;
};

/** The opening tag of the next element of this name, with everything up to its closing bracket. */
export const nextTag = (xml: string, from: number, name: string): { tag: string; next: number } | undefined => {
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

/** The value of one attribute of an opening tag. The name is a constant of this code, never of the file. */
export const attributeOf = (tag: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** The texts of every element of this name: `t` in a workbook, `text:p` in an OpenDocument sheet. */
export const textsOf = (xml: string, name: string): string => {
  let cursor = 0;
  let text = '';
  for (;;) {
    const element = nextElement(xml, cursor, name);
    if (!element) {
      return text;
    }
    text += element.content;
    cursor = element.next;
  }
};

/** An archive with entries, or nothing. Found by its directory, so bytes put in front of one hide nothing. */
export const openArchive = async (buffer: Buffer): Promise<JSZip | undefined> => {
  const zip = await JSZip.loadAsync(buffer).catch(() => undefined);
  return zip !== undefined && Object.keys(zip.files).length > 0 ? zip : undefined;
};

/**
 * Parts that hold macros. Excel keeps its VBA project in `vbaProject.bin` and its old Excel 4.0 macro sheets under
 * `macrosheets/`; LibreOffice keeps Basic libraries under `Basic/` and Python or JavaScript macros under `Scripts/`.
 */
const MACRO_PART = /(^|\/)vbaProject\.bin$|(^|\/)macrosheets\/|^Basic\/|^Scripts\//i;

/** A media type in an OpenDocument manifest that names a script or a macro library. */
const SCRIPT_MEDIA_TYPE = /script|basic|macro/i;

/** The OpenDocument manifest, which lists every part a package holds with its media type. */
const MANIFEST_PATH = 'META-INF/manifest.xml';

/** True when the OpenDocument manifest lists a part under a macro folder, or a part of a script media type. */
const manifestNamesMacros = async (zip: JSZip): Promise<boolean> => {
  const manifest = await readPart(zip, MANIFEST_PATH);
  if (!manifest) {
    return false;
  }
  let cursor = 0;
  for (;;) {
    const entry = nextTag(manifest, cursor, 'manifest:file-entry');
    if (!entry) {
      return false;
    }
    cursor = entry.next;
    const path = attributeOf(entry.tag, 'manifest:full-path') ?? '';
    const mediaType = attributeOf(entry.tag, 'manifest:media-type') ?? '';
    if (MACRO_PART.test(path) || SCRIPT_MEDIA_TYPE.test(mediaType)) {
      return true;
    }
  }
};

/**
 * A workbook or an OpenDocument spreadsheet that carries macros, whatever its name and its declared type say:
 * a macro part in the archive, or a manifest entry that names one.
 */
export const hasMacros = async (zip: JSZip): Promise<boolean> =>
  zip.file(MACRO_PART).length > 0 || (await manifestNamesMacros(zip));

/**
 * The old binary workbook. Windows gives a .csv and a .xls the same type, so the type alone cannot tell them
 * apart; the file's first bytes can.
 */
export const isLegacyWorkbook = (buffer: Buffer): boolean =>
  buffer.subarray(0, OLE2_SIGNATURE.length).equals(OLE2_SIGNATURE);

/**
 * The part of the workbook's first sheet. Sheets are ordered in `workbook.xml` and their parts are named in
 * the order they were created, so a workbook whose sheets were reordered would otherwise be read from the
 * wrong one. Nothing is returned when the relationships cannot be read.
 */
export const firstSheetPath = async (zip: JSZip): Promise<string | undefined> => {
  const [workbook, relationships] = await Promise.all([
    readPart(zip, 'xl/workbook.xml'),
    readPart(zip, 'xl/_rels/workbook.xml.rels'),
  ]);
  if (!workbook || !relationships) {
    return undefined;
  }
  const sheet = nextTag(workbook, workbook.indexOf('<sheets'), 'sheet')?.tag;
  const id = sheet ? attributeOf(sheet, 'r:id') : undefined;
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
    if (attributeOf(relationship.tag, 'Id') !== id) {
      continue;
    }
    const target = attributeOf(relationship.tag, 'Target');
    if (!target) {
      return undefined;
    }
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return zip.file(path) ? path : undefined;
  }
};

/** The texts of the shared-strings table a cell of type `s` points into, up to the highest index wanted. */
export const readSharedStrings = async (zip: JSZip, upTo: number, limit?: number): Promise<string[]> => {
  const xml = await readPart(zip, 'xl/sharedStrings.xml', limit ?? MAX_HEADER_PART_BYTES);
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
    items.push(decodeXml(textsOf(item.content.slice(0, MAX_ROW_CHARS), 't')));
    cursor = item.next;
  }
  return items;
};
