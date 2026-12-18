import { HttpException, HttpStatus } from '@nestjs/common';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { UploadError } from 'src/shared/enums/upload-error.enum';
import { SCANNER_UNAVAILABLE_MESSAGE } from 'src/modules/antivirus/antivirus.constants';

/**
 * Upload failures in the project's errors[] envelope.
 *
 * No response body carries the malware signature, the raw daemon reply, the scanner host or port,
 * or exception text. Those go to the log only, so containment does not depend on a downstream
 * layer remembering to strip them.
 */
export class UploadException extends HttpException {
  constructor(status: HttpStatus, errorInfo: ValidationErrorInfo) {
    super({ errors: [errorInfo], errorMessage: 'Upload Exception' }, status);
  }
}

export class VirusDetectedException extends UploadException {
  constructor() {
    super(
      HttpStatus.UNPROCESSABLE_ENTITY,
      new ValidationErrorInfo({
        constraint: 'virusScan',
        message: 'Virus detected',
        property: 'file',
        code: UploadError.VirusDetected,
      }),
    );
  }
}

export class VirusScannerUnavailableException extends UploadException {
  constructor() {
    super(
      HttpStatus.SERVICE_UNAVAILABLE,
      new ValidationErrorInfo({
        constraint: 'virusScan',
        message: SCANNER_UNAVAILABLE_MESSAGE,
        property: 'file',
        code: UploadError.VirusScannerUnavailable,
      }),
    );
  }
}

export class FileTooLargeException extends UploadException {
  constructor(limitInBytes: number) {
    super(
      HttpStatus.PAYLOAD_TOO_LARGE,
      new ValidationErrorInfo({
        constraint: 'maxFileSize',
        message: `File too large (limit: ${limitInBytes} bytes)`,
        property: 'file',
        code: UploadError.FileTooLarge,
      }),
    );
  }
}

export class InternalUploadErrorException extends UploadException {
  constructor() {
    super(
      HttpStatus.INTERNAL_SERVER_ERROR,
      new ValidationErrorInfo({
        constraint: 'upload',
        message: 'The file could not be uploaded',
        property: 'file',
        code: UploadError.InternalUploadError,
      }),
    );
  }
}

/** True for the rejections the scan gate raises, used where failures must not be swallowed. */
export const isUploadException = (error: unknown): error is UploadException => error instanceof UploadException;
