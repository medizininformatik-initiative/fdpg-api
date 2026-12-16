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
 * The headers a picture is served with: the type stored at upload (PNG or JPEG, read from the bytes), shown in
 * place, never sniffed into another type, and sandboxed should a browser open it on its own.
 */
export const TEXT_IMAGE_RESPONSE_HEADERS = (mimetype: string): Record<string, string> => ({
  'Content-Type': mimetype,
  'Content-Disposition': 'inline',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cache-Control': 'private, max-age=300',
});

export const textImageResponse = (response: Response | undefined, image: TextImageFile): StreamableFile => {
  response?.set(TEXT_IMAGE_RESPONSE_HEADERS(image.mimetype));
  return new StreamableFile(image.buffer);
};
