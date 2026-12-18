import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { getUploadMaxFileSize } from '../constants/upload-types';
import { UploadPurpose } from '../enums/upload-purpose.enum';
import { getAllowedMimetypes } from './upload-check.util';
import { validateMimetype } from './validate-mimetype.util';

/**
 * Builds the interceptor options for an upload route.
 *
 * A route can serve several purposes: `POST /proposals/:id/upload` carries the purpose in the
 * request body, and multipart parts arrive in whatever order the client sends them, so the body
 * field is not reliably available while the file is being read. This layer therefore accepts what
 * any of the route's purposes accepts, and the purpose's own list is applied once it is known.
 */

const toArray = (purposes: UploadPurpose | UploadPurpose[]): UploadPurpose[] =>
  Array.isArray(purposes) ? purposes : [purposes];

const routeMimetypes = (purposes: UploadPurpose[]): SupportedMimetype[] => [
  ...new Set(purposes.flatMap((purpose) => getAllowedMimetypes(purpose))),
];

export const createMulterOptions = (purposes: UploadPurpose | UploadPurpose[]): MulterOptions => {
  const allowed = routeMimetypes(toArray(purposes));

  return {
    limits: {
      // The scan gate enforces the same limit again for ingestion paths that have no controller.
      fileSize: getUploadMaxFileSize(),
    },
    fileFilter: (_req, file, cb) => {
      try {
        validateMimetype(file, allowed);
      } catch (error) {
        return cb(error, false);
      }

      // https://github.com/expressjs/multer/pull/1102#issuecomment-1214736616
      if (!/[^\u0000-ÿ]/.test(file.originalname)) {
        file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
      }

      cb(null, true);
    },
  };
};
