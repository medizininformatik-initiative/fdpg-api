import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { ValidationErrorInfo } from '../dto/validation/validation-error-info.dto';
import { BadRequestError } from '../enums/bad-request-error.enum';
import { UploadPurpose } from '../enums/upload-purpose.enum';
import { isProbeable, probeContent } from './content-probe.util';
import {
  ContentTypeSource,
  ContentTypeVerdict,
  detectContentType,
  logContentTypeDetection,
} from './detect-content-type.util';
import { decideUpload, getAllowedMimetypes, resolveUploadCheckModeFor, UploadDecision } from './upload-check.util';
import { validateMimetype } from './validate-mimetype.util';

/**
 * Checks an uploaded file: the declared type against the purpose's list, then the content against
 * the declared type.
 *
 * It lives apart from the storage service because not every upload is stored as an object. The
 * alert banner logo, for one, is encoded into a configuration document and never reaches a bucket,
 * and a check that only runs on the way to storage would skip it.
 */

export interface UploadCheckLogger {
  warn: (message: unknown) => void;
  debug: (message: unknown) => void;
}

/** The fields the check reads, so a caller holding a file only in part needs no cast. */
export type CheckableFile = Pick<Express.Multer.File, 'mimetype' | 'originalname' | 'buffer' | 'size'>;

/**
 * @param objectName Identifies the upload in the log. A storage key where the file is stored, and
 * a stable label where it is not.
 */
export const checkUpload = async (
  logger: UploadCheckLogger,
  file: CheckableFile,
  purpose: UploadPurpose,
  objectName: string,
): Promise<void> => {
  validateMimetype(file, getAllowedMimetypes(purpose));

  const detection = await detectContentType(file);
  logContentTypeDetection(logger, detection, {
    blobName: objectName,
    size: file?.size,
    source: ContentTypeSource.Upload,
  });

  const probe =
    detection.verdict === ContentTypeVerdict.Inconclusive && isProbeable(file?.mimetype)
      ? await probeContent(file?.mimetype, file?.buffer)
      : undefined;
  const outcome = decideUpload(resolveUploadCheckModeFor(purpose), detection, probe);

  if (outcome.decision === UploadDecision.Accept) {
    if (outcome.observedOnly) {
      logger.warn({
        event: 'file-upload-check',
        outcome: 'observed',
        purpose,
        blobName: objectName,
        reason: outcome.reason,
      });
    }
    return;
  }

  logger.warn({
    event: 'file-upload-check',
    outcome: outcome.decision,
    purpose,
    blobName: objectName,
    reason: outcome.reason,
  });

  throw new ValidationException([
    new ValidationErrorInfo({
      constraint: 'matchingContentType',
      message: `The content of the file does not match its type "${file.mimetype}".`,
      property: 'file',
      code: BadRequestError.UploadContentTypeMismatch,
    }),
  ]);
};
