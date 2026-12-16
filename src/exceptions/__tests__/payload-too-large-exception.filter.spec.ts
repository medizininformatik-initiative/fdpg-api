import { ArgumentsHost, PayloadTooLargeException } from '@nestjs/common';
import { MAX_VARIABLE_FILE_BYTES } from 'src/shared/constants/upload-types';
import { PayloadTooLargeExceptionFilter, rememberRouteUploadLimit } from '../upload/payload-too-large-exception.filter';

const hostFor = (request: object) => {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
};

const multipart = () => ({ headers: { 'content-type': 'multipart/form-data; boundary=x' } });

describe('PayloadTooLargeExceptionFilter', () => {
  const filter = new PayloadTooLargeExceptionFilter();
  const originalLimit = process.env.UPLOAD_MAX_FILE_SIZE;

  beforeEach(() => {
    process.env.UPLOAD_MAX_FILE_SIZE = '24000000';
  });

  afterAll(() => {
    process.env.UPLOAD_MAX_FILE_SIZE = originalLimit;
  });

  it('names the global limit on a route without its own', () => {
    const { host, status, json } = hostFor(multipart());

    filter.catch(new PayloadTooLargeException('File too large'), host);

    expect(status).toHaveBeenCalledWith(413);
    expect(json.mock.calls[0][0].errors[0].message).toBe('File too large (limit: 24000000 bytes)');
  });

  it("names the route's own limit when the route recorded one (S11)", () => {
    const request = multipart();
    rememberRouteUploadLimit(request, MAX_VARIABLE_FILE_BYTES);
    const { host, json } = hostFor(request);

    filter.catch(new PayloadTooLargeException('File too large'), host);

    expect(json.mock.calls[0][0].errors[0].message).toBe(`File too large (limit: ${MAX_VARIABLE_FILE_BYTES} bytes)`);
  });

  it('keeps the framework answer for a body that is not multipart', () => {
    const { host, json } = hostFor({ headers: { 'content-type': 'application/json' } });
    const exception = new PayloadTooLargeException('Body too large');

    filter.catch(exception, host);

    expect(json).toHaveBeenCalledWith(exception.getResponse());
  });
});
