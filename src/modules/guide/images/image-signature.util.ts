import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';

/** The pictures the guide and the guidance take. */
export type TextImageMimetype = SupportedMimetype.Png | SupportedMimetype.Jpeg;

/** PNG: the eight-byte signature of the PNG specification. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** JPEG: start of image (FF D8) followed by the first marker's FF. */
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const startsWith = (buffer: Uint8Array, signature: number[]): boolean =>
  buffer.length >= signature.length && signature.every((byte, index) => buffer[index] === byte);

/**
 * The type of a picture read from its first bytes (FDPG-6, FDPG-28). The file name and the type the browser
 * declared are never consulted, so an SVG, a GIF or a program renamed to `.png` is refused. `undefined` means
 * neither PNG nor JPEG.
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
  return undefined;
};
