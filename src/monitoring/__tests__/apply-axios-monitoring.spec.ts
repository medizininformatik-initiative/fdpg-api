import { Logger } from '@nestjs/common';
import axios, { AxiosError, AxiosInstance } from 'axios';
import { inspect } from 'util';
import { applyAxiosMonitoring } from '../apply-axios-monitoring';

describe('applyAxiosMonitoring', () => {
  const CLIENT_SECRET = 'super-secret-value';

  let loggerErrorSpy: jest.SpyInstance;

  function createFailingClient(
    status = 401,
    responseData: unknown = { error: 'invalid_client', error_description: 'Invalid client credentials' },
  ): AxiosInstance {
    const instance = axios.create({
      baseURL: 'http://keycloak.example.com',
      // A custom adapter is responsible for rejecting on an error status itself,
      // so it throws the AxiosError that the real adapters would produce.
      adapter: (async (config: any) => {
        const response = {
          data: responseData,
          status,
          statusText: 'Unauthorized',
          headers: {},
          config,
        };

        throw new AxiosError(
          `Request failed with status code ${status}`,
          status === 401 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE,
          config,
          {},
          response as any,
        );
      }) as any,
    });

    applyAxiosMonitoring(instance);
    return instance;
  }

  function loggedErrorPayloads(): string {
    return loggerErrorSpy.mock.calls.map((call) => inspect(call[0], { depth: null })).join('\n');
  }

  beforeEach(() => {
    loggerErrorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('masks the client secret of a form-encoded token request instead of logging it verbatim', async () => {
    const client = createFailingClient();

    await expect(
      client.post(
        '/token',
        new URLSearchParams({
          client_id: 'client-id',
          client_secret: CLIENT_SECRET,
          grant_type: 'client_credentials',
        }),
      ),
    ).rejects.toBeDefined();

    const logged = loggedErrorPayloads();
    expect(logged).not.toContain(CLIENT_SECRET);
    expect(logged).toContain('client_secret=***MASKED***');
    expect(logged).toContain('client_id=client-id');
  });

  it('masks sensitive fields in a JSON request body', async () => {
    const client = createFailingClient(500);

    await expect(
      client.post('/login', { username: 'someone', password: CLIENT_SECRET, access_token: 'a-token' }),
    ).rejects.toBeDefined();

    const logged = loggedErrorPayloads();
    expect(logged).not.toContain(CLIENT_SECRET);
    expect(logged).not.toContain('a-token');
    expect(logged).toContain('someone');
  });

  it('logs a bounded error summary that stays JSON-serializable despite the BigInt start time', async () => {
    const client = createFailingClient();

    await expect(
      client.post('/token', new URLSearchParams({ grant_type: 'client_credentials' })),
    ).rejects.toBeDefined();

    const payload = loggerErrorSpy.mock.calls[0][0] as any;

    expect(() => JSON.stringify(payload)).not.toThrow();
    expect(payload.err).toEqual(
      expect.objectContaining({ status: 401, code: 'ERR_BAD_REQUEST', method: 'POST', url: '/token' }),
    );
  });

  it('does not log the raw request config, so the metadata and socket internals stay out of the log', async () => {
    const client = createFailingClient();

    await expect(
      client.post('/token', new URLSearchParams({ grant_type: 'client_credentials' })),
    ).rejects.toBeDefined();

    const payload = loggerErrorSpy.mock.calls[0][0] as any;

    expect(payload.err.config).toBeUndefined();
    expect(payload.err.request).toBeUndefined();
    expect(payload.err.response).toBeUndefined();
  });

  it('keeps the upstream response body and stack so a failure stays diagnosable', async () => {
    const client = createFailingClient();

    await expect(
      client.post('/token', new URLSearchParams({ grant_type: 'client_credentials' })),
    ).rejects.toBeDefined();

    const payload = loggerErrorSpy.mock.calls[0][0] as any;

    expect(payload.err.resBody).toEqual(
      expect.objectContaining({ error: 'invalid_client', error_description: 'Invalid client credentials' }),
    );
    expect(typeof payload.err.stack).toBe('string');
    expect(payload.err.stack.length).toBeGreaterThan(0);
  });

  it('masks sensitive fields in the response body as well as the request body', async () => {
    const client = createFailingClient(500, { access_token: 'a-response-token', error: 'server_error' });

    await expect(
      client.post('/token', new URLSearchParams({ grant_type: 'client_credentials' })),
    ).rejects.toBeDefined();

    const logged = loggedErrorPayloads();
    expect(logged).not.toContain('a-response-token');
    expect(logged).toContain('server_error');
  });

  it('replaces a binary response payload with a placeholder instead of enumerating it byte by byte', async () => {
    const client = createFailingClient(500, { name: 'export.zip', report: Buffer.alloc(4096, 1) });

    await expect(client.post('/export', { id: 'abc' })).rejects.toBeDefined();

    const payload = loggerErrorSpy.mock.calls[0][0] as any;

    expect(payload.err.resBody).toEqual({ name: 'export.zip', report: '[binary body]' });
    expect(inspect(payload.err.resBody, { depth: null }).length).toBeLessThan(200);
  });

  it('replaces a typed-array response payload with a placeholder', async () => {
    const client = createFailingClient(500, new Uint8Array(4096));

    await expect(client.post('/export', { id: 'abc' })).rejects.toBeDefined();

    const payload = loggerErrorSpy.mock.calls[0][0] as any;

    expect(payload.err.resBody).toBe('[binary body]');
  });

  it('replaces a stream body with a placeholder rather than walking it', async () => {
    const client = createFailingClient();
    const stream = { pipe: () => undefined, readable: true };

    await expect(client.post('/upload', stream)).rejects.toBeDefined();

    const logged = loggedErrorPayloads();
    expect(logged).toContain('[stream body]');
  });
});
