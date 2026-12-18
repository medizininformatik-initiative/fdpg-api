import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { isSvgDocument } from './svg-sanitize.util';

/** The pictures the guide, the data sources' notes and the guidance take. */
export type TextImageMimetype = SupportedMimetype.Png | SupportedMimetype.Jpeg | SupportedMimetype.Svg;

/** PNG: the eight-byte signature of the PNG specification. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** JPEG: start of image (FF D8) followed by the first marker's FF. */
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const startsWith = (buffer: Uint8Array, signature: number[]): boolean =>
  buffer.length >= signature.length && signature.every((byte, index) => buffer[index] === byte);

/**
 * The type of a picture read from its content (FDPG-6, FDPG-28): PNG and JPEG from their first bytes, SVG when the
 * whole file is well-formed XML with an `<svg>` root element. The file name and the type the browser declared are
 * never consulted, so a GIF, an HTML page or a program renamed to `.png` or `.svg` is refused. `undefined` means
 * none of the three. An SVG is still cleaned before it is stored (`sanitizeSvg`).
 */
export const detectTextImageType = (buffer: Uint8Array | undefined | null): TextImageMimetype | undefined => {
  if (!buffer) {
    return undefined;
  }
  if (startsWith(buffer, PNG_SIGNATURE)) {
    return SupportedMimetype.Png;
  }
  if (startsWith(buffer, JPEG_SIGNATURE)) {
    return SupportedMimetype.Jpeg;
  }
  if (isSvgDocument(buffer)) {
    return SupportedMimetype.Svg;
  }
  return undefined;
};
