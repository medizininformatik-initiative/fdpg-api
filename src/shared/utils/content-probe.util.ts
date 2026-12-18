import * as JSZip from 'jszip';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';

/**
 * Looks inside a file when its magic bytes settle nothing.
 *
 * Two kinds of file need this. ZIP-based office formats all start with the same ZIP signature,
 * so detection can only say "a ZIP container"; the entries inside say which format it is. CSV,
 * TXT and JSON have no signature at all, so the only evidence is whether the bytes parse.
 *
 * A probe never guesses. It contradicts a declared type only on positive evidence and returns
 * `Unknown` whenever it cannot tell, so an undetectable file is never refused for being
 * undetectable.
 */

export enum ProbeVerdict {
  /** The content matches the declared type. */
  Confirmed = 'confirmed',
  /** The content positively contradicts the declared type. */
  Contradicted = 'contradicted',
  /** No conclusion. The file is accepted on the strength of the other checks. */
  Unknown = 'unknown',
}

export interface ContentProbeResult {
  verdict: ProbeVerdict;
  /** Short, content-free reason, suitable for logs. */
  detail?: string;
}

/** Whole-file parsing is skipped above this size; the probe reports `Unknown` instead. */
export const MAX_PROBE_BYTES = 10_000_000;

/** Lines of a delimited file examined before deciding its shape. */
const CSV_SAMPLE_LINES = 20;

const CSV_DELIMITERS = [',', ';', '\t', '|'];

const OOXML_MARKERS: ReadonlyMap<string, string> = new Map([
  [SupportedMimetype.MsExcelX, 'xl/workbook.xml'],
  [SupportedMimetype.MsWordX, 'word/document.xml'],
  [SupportedMimetype.MsPowerpointX, 'ppt/presentation.xml'],
]);

const OPENDOCUMENT_MIMETYPES: ReadonlySet<string> = new Set([
  SupportedMimetype.OpendocumentChart,
  SupportedMimetype.OpendocumentFormula,
  SupportedMimetype.OpendocumentGraphics,
  SupportedMimetype.OpendocumentImage,
  SupportedMimetype.OpendocumentPresentation,
  SupportedMimetype.OpendocumentSpreadsheet,
  SupportedMimetype.OpendocumentText,
]);

const unknown = (detail?: string): ContentProbeResult => ({ verdict: ProbeVerdict.Unknown, detail });

const confirmed = (): ContentProbeResult => ({ verdict: ProbeVerdict.Confirmed });

const contradicted = (detail: string): ContentProbeResult => ({ verdict: ProbeVerdict.Contradicted, detail });

const decodeUtf8 = (buffer: Buffer): string | undefined => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return undefined;
  }
};

const hasNullByte = (buffer: Buffer): boolean => buffer.includes(0x00);

/**
 * UTF-16 text holds a NUL beside every ASCII character, so the binary test below would read a
 * perfectly good spreadsheet export as binary. Only a byte-order mark is treated as evidence;
 * UTF-16 without one is indistinguishable from binary on these bytes.
 */
const hasUtf16Bom = (buffer: Buffer): boolean =>
  buffer.length >= 2 && ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff));

const countFields = (line: string, delimiter: string): number => {
  let fields = 1;
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      // A doubled quote inside a quoted field is an escaped quote, not a terminator.
      if (inQuotes && line[index + 1] === '"') {
        index += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (character === delimiter && !inQuotes) {
      fields += 1;
    }
  }

  return fields;
};

const probeDelimitedText = (buffer: Buffer): ContentProbeResult => {
  if (hasUtf16Bom(buffer)) {
    return unknown('UTF-16 text; the column shape cannot be read from these bytes');
  }

  if (hasNullByte(buffer)) {
    return contradicted('binary content in a text format');
  }

  const text = decodeUtf8(buffer);
  if (text === undefined) {
    return unknown('not UTF-8; another text encoding cannot be ruled out');
  }

  const lines = text
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim().length > 0)
    .slice(0, CSV_SAMPLE_LINES);

  if (lines.length === 0) {
    return unknown('no content to examine');
  }

  // A single column is a valid CSV, so a file with no delimiter at all still passes.
  const consistent = CSV_DELIMITERS.some((delimiter) => {
    const counts = lines.map((line) => countFields(line, delimiter));
    return counts[0] > 1 && counts.every((count) => count === counts[0]);
  });

  return consistent ? confirmed() : unknown('no delimiter gives a consistent column count');
};

const probePlainText = (buffer: Buffer): ContentProbeResult => {
  if (hasUtf16Bom(buffer)) {
    return unknown('UTF-16 text; another encoding cannot be ruled out');
  }

  if (hasNullByte(buffer)) {
    return contradicted('binary content in a text format');
  }
  return decodeUtf8(buffer) === undefined
    ? unknown('not UTF-8; another text encoding cannot be ruled out')
    : confirmed();
};

const probeJson = (buffer: Buffer): ContentProbeResult => {
  const text = decodeUtf8(buffer);
  if (text === undefined) {
    return contradicted('not UTF-8, so not JSON');
  }
  try {
    JSON.parse(text);
    return confirmed();
  } catch {
    return contradicted('does not parse as JSON');
  }
};

const readZip = async (buffer: Buffer): Promise<JSZip | undefined> => {
  try {
    return await JSZip.loadAsync(buffer);
  } catch {
    return undefined;
  }
};

const probeOoxml = async (buffer: Buffer, marker: string): Promise<ContentProbeResult> => {
  const zip = await readZip(buffer);
  if (zip === undefined) {
    return unknown('not a readable ZIP container');
  }

  if (zip.file(marker) === null) {
    return contradicted('office container without the expected main part');
  }

  return confirmed();
};

const probeOpendocument = async (buffer: Buffer, declaredMimetype: string): Promise<ContentProbeResult> => {
  const zip = await readZip(buffer);
  if (zip === undefined) {
    return unknown('not a readable ZIP container');
  }

  const mimetypeEntry = zip.file('mimetype');
  if (mimetypeEntry === null) {
    return contradicted('OpenDocument container without a mimetype entry');
  }

  const declared = (await mimetypeEntry.async('string')).trim();
  return declared === declaredMimetype ? confirmed() : contradicted('OpenDocument container of a different type');
};

/** True for the declared types a probe can say anything about. */
export const isProbeable = (declaredMimetype: string | undefined): boolean =>
  declaredMimetype !== undefined &&
  (OOXML_MARKERS.has(declaredMimetype) ||
    OPENDOCUMENT_MIMETYPES.has(declaredMimetype) ||
    declaredMimetype === SupportedMimetype.Csv ||
    declaredMimetype === SupportedMimetype.Json ||
    declaredMimetype === SupportedMimetype.Text);

/** Never throws. Anything unexpected becomes `Unknown`, which accepts the file. */
export const probeContent = async (
  declaredMimetype: string | undefined,
  buffer: unknown,
): Promise<ContentProbeResult> => {
  if (declaredMimetype === undefined || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    return unknown('nothing to examine');
  }

  if (buffer.length > MAX_PROBE_BYTES) {
    return unknown('file larger than the probe limit');
  }

  try {
    const marker = OOXML_MARKERS.get(declaredMimetype);
    if (marker !== undefined) {
      return await probeOoxml(buffer, marker);
    }
    if (OPENDOCUMENT_MIMETYPES.has(declaredMimetype)) {
      return await probeOpendocument(buffer, declaredMimetype);
    }
    if (declaredMimetype === SupportedMimetype.Csv) {
      return probeDelimitedText(buffer);
    }
    if (declaredMimetype === SupportedMimetype.Json) {
      return probeJson(buffer);
    }
    if (declaredMimetype === SupportedMimetype.Text) {
      return probePlainText(buffer);
    }
  } catch {
    return unknown('probe failed');
  }

  return unknown('no probe for this type');
};
