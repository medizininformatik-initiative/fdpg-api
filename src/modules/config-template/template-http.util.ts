import { StreamableFile } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { Response } from 'express';
import { rememberRouteUploadLimit } from 'src/exceptions/upload/payload-too-large-exception.filter';
import { MAX_VARIABLE_FILE_BYTES } from 'src/shared/constants/upload-types';
import { assertNotMacroWorkbookType } from './import/template-format';
import { TemplateDownload } from './service/config-template.service';

/**
 * The multer options of the two template upload routes: the size limit, the file name read as UTF-8, and an
 * Excel macro format refused by name or declared type with the macro refusal rather than as an unknown type.
 *
 * The limit is the one the workshops gave for a researcher's marked file; the data source's own template uses it
 * too, because a template large enough to pass it is already far beyond a list of variables.
 */
export const templateMulterOptions = (): MulterOptions => ({
  limits: { fileSize: MAX_VARIABLE_FILE_BYTES },
  fileFilter: (request, file, callback) => {
    rememberRouteUploadLimit(request, MAX_VARIABLE_FILE_BYTES);
    // https://github.com/expressjs/multer/pull/1102#issuecomment-1214736616
    if (!/[^\u0000-ÿ]/.test(file.originalname)) {
      file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    }
    try {
      assertNotMacroWorkbookType(file);
    } catch (error) {
      return callback(error, false);
    }
    callback(null, true);
  },
});

/** Sends a stored file back under the name it was uploaded with. */
export const fileResponse = (response: Response | undefined, download: TemplateDownload): StreamableFile => {
  const asciiName = download.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  response?.set({
    'Content-Type': download.mimetype,
    'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(download.fileName)}`,
  });
  return new StreamableFile(download.buffer);
};
