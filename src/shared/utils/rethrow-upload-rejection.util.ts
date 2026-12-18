import { isUploadException } from 'src/exceptions/upload/upload.exception';
import { ValidationException } from 'src/exceptions/validation/validation.exception';

/**
 * Re-throws an upload refusal that Promise.allSettled would otherwise discard.
 *
 * Keeping only fulfilled results is deliberate tolerance for transient failures, but applied to a
 * refusal it would answer 2xx while silently dropping the file: left out of the report without a
 * word to the caller, and still handed to the public bucket. Both refusals propagate, the type
 * check's and the scan gate's; every other rejection keeps the existing tolerance.
 */
export const isUploadRefusal = (reason: unknown): boolean =>
  isUploadException(reason) || reason instanceof ValidationException;

export const rethrowUploadRejection = (results: PromiseSettledResult<unknown>[]): void => {
  for (const result of results) {
    if (result.status === 'rejected' && isUploadRefusal(result.reason)) {
      throw result.reason;
    }
  }
};
