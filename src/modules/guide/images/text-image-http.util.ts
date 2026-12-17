import { StreamableFile } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { Response } from 'express';
import { rememberRouteUploadLimit } from 'src/exceptions/upload/payload-too-large-exception.filter';
import { MAX_TEXT_IMAGE_BYTES } from 'src/shared/constants/upload-types';
import { TextImageFile } from './text-image.service';

/** The multer options of the picture upload routes: one file of at most 2 MB (413 above). */
export const textImageMulterOptions = (): MulterOptions => ({
  limits: { fileSize: MAX_TEXT_IMAGE_BYTES, files: 1 },
  fileFilter: (request, _file, callback) => {
    rememberRouteUploadLimit(request, MAX_TEXT_IMAGE_BYTES);
    callback(null, true);
  },
});

/**
 * The headers every picture route sends, for every picture type: the type stored at upload (PNG, JPEG or SVG, read
 * from the content), shown in place, never sniffed into another type, and sandboxed should a browser open it on its
 * own. The policy lets a cleaned SVG keep its inline styles and nothing else: no script, no request, no frame.
 */
export const TEXT_IMAGE_RESPONSE_HEADERS = (mimetype: string): Record<string, string> => ({
  'Content-Type': mimetype,
  'Content-Disposition': 'inline',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cache-Control': 'private, max-age=300',
});

export const textImageResponse = (response: Response | undefined, image: TextImageFile): StreamableFile => {
  response?.set(TEXT_IMAGE_RESPONSE_HEADERS(image.mimetype));
  return new StreamableFile(image.buffer);
};
