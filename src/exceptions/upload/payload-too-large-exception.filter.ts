import { ArgumentsHost, Catch, ExceptionFilter, PayloadTooLargeException } from '@nestjs/common';
import { getUploadMaxFileSize } from 'src/shared/constants/upload-types';
import { FileTooLargeException } from './upload.exception';

const ROUTE_UPLOAD_LIMIT = Symbol('routeUploadLimitBytes');

/**
 * Records a route's own file size limit on the request, from the route's multer file filter, which runs before the
 * file is read. The 413 then names that limit instead of the global one (S11).
 */
export const rememberRouteUploadLimit = (request: object, limitInBytes: number): void => {
  request[ROUTE_UPLOAD_LIMIT] = limitInBytes;
};

const routeUploadLimit = (request: object | undefined): number =>
  (request?.[ROUTE_UPLOAD_LIMIT] as number | undefined) ?? getUploadMaxFileSize();

/**
 * Multer aborts an oversized upload during body parsing, before any handler runs, and Nest turns
 * that into a framework-shaped 413. This rewrites it into the errors[] envelope so the client sees
 * the same FileTooLarge code it gets from the scan gate.
 *
 * Only multipart requests are rewritten; an oversized JSON body keeps the framework response.
 */
@Catch(PayloadTooLargeException)
export class PayloadTooLargeExceptionFilter implements ExceptionFilter {
  catch(exception: PayloadTooLargeException, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest();
    const response = ctx.getResponse();
    const status = exception.getStatus();

    const contentType: string = request?.headers?.['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
      response.status(status).json(exception.getResponse());
      return;
    }

    response.status(status).json(new FileTooLargeException(routeUploadLimit(request)).getResponse());
  }
}
