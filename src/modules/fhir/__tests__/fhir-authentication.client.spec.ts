import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { FhirAuthenticationClient } from '../fhir-authentication.client';

describe('FhirAuthenticationClient', () => {
  const baseConfig: Record<string, string | undefined> = {
    KEYCLOAK_HOST: 'https://keycloak.example.com',
    KEYCLOAK_REALM: 'realm',
    KEYCLOAK_CLIENT_FOR_FEASIBILITY_ID: 'client-id',
    KEYCLOAK_CLIENT_FOR_FEASIBILITY_SECRET: 'super-secret-value',
  };

  let fakeAxiosInstance: {
    post: jest.Mock;
    interceptors: { request: { use: jest.Mock }; response: { use: jest.Mock } };
  };
  let loggerErrorSpy: jest.SpyInstance;

  function createClient(overrides: Record<string, string | undefined> = {}): FhirAuthenticationClient {
    const values = { ...baseConfig, ...overrides };
    const configService = {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;

    return new FhirAuthenticationClient(configService);
  }

  beforeEach(() => {
    fakeAxiosInstance = {
      post: jest.fn(),
      interceptors: {
        request: { use: jest.fn() },
        response: { use: jest.fn() },
      },
    };
    jest.spyOn(axios, 'create').mockReturnValue(fakeAxiosInstance as any);
    loggerErrorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the token payload unchanged on a successful call (regression)', async () => {
    const tokenPayload = {
      access_token: 'abc',
      expires_in: 60,
      refresh_expires_in: 120,
      token_type: 'Bearer',
      'not-before-policy': 0,
      scope: 'x',
    };
    fakeAxiosInstance.post.mockResolvedValue({ data: tokenPayload });

    const client = createClient();

    await expect(client.obtainToken()).resolves.toEqual(tokenPayload);
  });

  it('resolves to undefined (not throw) when the caught error graph contains a BigInt in the response body', async () => {
    const error: any = new Error('request failed');
    error.response = {
      status: 503,
      statusText: 'Service Unavailable',
      data: { error_description: 'unavailable', traceId: BigInt(42) },
    };
    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient();

    await expect(client.obtainToken()).resolves.toBeUndefined();

    const loggedMessages = loggerErrorSpy.mock.calls.map((call) => call[0]).join('\n');
    expect(loggedMessages).toContain('503');
    expect(loggedMessages).toContain('unavailable');
  });

  it('resolves to undefined (not throw) for the real production failure shape: a BigInt request timestamp from apply-axios-monitoring', async () => {
    // apply-axios-monitoring adds metadata.startTime as a BigInt to each request config.
    // Failed Axios errors retain that config, and AxiosError#toJSON() includes it,
    // reproducing the BigInt serialization failure.
    const error: any = new Error('Request failed with status code 500');
    error.name = 'AxiosError';
    error.code = 'ERR_BAD_RESPONSE';
    error.config = {
      url: 'https://keycloak.example.com/auth/realms/realm/protocol/openid-connect/token',
      metadata: { startTime: process.hrtime.bigint() },
    };
    error.response = { status: 500, statusText: 'Internal Server Error', data: { error_description: 'boom' } };
    // Mirrors AxiosError#toJSON(), which JSON.stringify would invoke on the raw error —
    // this is what made the BigInt reachable from `JSON.stringify({ e, error })`.
    error.toJSON = () => ({ message: error.message, name: error.name, code: error.code, config: error.config });
    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient();

    await expect(client.obtainToken()).resolves.toBeUndefined();
  });

  it('resolves to undefined (not throw) for a plain network error without an axios response', async () => {
    fakeAxiosInstance.post.mockRejectedValue(new Error('ECONNREFUSED'));

    const client = createClient();

    await expect(client.obtainToken()).resolves.toBeUndefined();
  });

  it('resolves to undefined (not throw) even if describeAuthError() itself throws while summarizing the error', async () => {
    // A throwing response getter simulates a malformed error. Error summarization must
    // not escape the protective handler or prevent the generic fallback log.
    const hostileError = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'response') {
            throw new Error('describeAuthError exploded via a hostile getter');
          }
          return undefined;
        },
      },
    );
    fakeAxiosInstance.post.mockRejectedValue(hostileError);

    const client = createClient();

    await expect(client.obtainToken()).resolves.toBeUndefined();

    const loggedMessages = loggerErrorSpy.mock.calls.map((call) => call[0]).join('\n');
    expect(loggedMessages).toContain('error details could not be logged');
  });

  it('preserves the network error code (e.g. ECONNREFUSED/ETIMEDOUT) in the bounded log output', async () => {
    const error: any = new Error('connect ECONNREFUSED 127.0.0.1:443');
    error.code = 'ECONNREFUSED';

    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient();
    await client.obtainToken();

    const loggedMessages = loggerErrorSpy.mock.calls.map((call) => call[0]).join('\n');
    expect(loggedMessages).toContain('ECONNREFUSED');
  });

  it('resolves to undefined (not throw) for a Keycloak 401 error body', async () => {
    const error: any = new Error('Request failed with status code 401');
    error.response = {
      status: 401,
      statusText: 'Unauthorized',
      data: { error: 'invalid_client', error_description: 'Invalid client credentials' },
    };
    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient();

    await expect(client.obtainToken()).resolves.toBeUndefined();
  });

  it('resolves to undefined (not throw) when the error response body is circular and cannot be JSON.stringified', async () => {
    const error: any = new Error('circular');
    error.response = { status: 500, statusText: 'Internal Server Error', data: {} };
    error.response.data.self = error.response.data;
    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient();

    await expect(client.obtainToken()).resolves.toBeUndefined();
  });

  it('only logs the bounded status/name/message/code summary, never the raw response body or request config', async () => {
    // Logging uses a bounded error summary rather than the raw Axios error, response
    // body, or request config, limiting accidental disclosure of sensitive information.
    const error: any = new Error('boom');
    error.response = { status: 500, statusText: 'Internal Server Error', data: { error_description: 'boom' } };
    error.config = { data: 'client_id=client-id&client_secret=super-secret-value&grant_type=client_credentials' };
    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient();
    await client.obtainToken();

    const loggedMessages = loggerErrorSpy.mock.calls.map((call) => call[0]).join('\n');
    expect(loggedMessages).not.toContain('super-secret-value');
  });

  it('does not throw during construction when KEYCLOAK_CLIENT_FOR_FEASIBILITY_SECRET is undefined', () => {
    fakeAxiosInstance.post.mockResolvedValue({ data: {} });

    expect(() => createClient({ KEYCLOAK_CLIENT_FOR_FEASIBILITY_SECRET: undefined })).not.toThrow();
  });

  it('resolves to undefined (not throw) when a token request fails with an undefined client secret', async () => {
    const error: any = new Error('invalid_client');
    error.response = { status: 401, statusText: 'Unauthorized', data: { error_description: 'invalid_client' } };
    fakeAxiosInstance.post.mockRejectedValue(error);

    const client = createClient({ KEYCLOAK_CLIENT_FOR_FEASIBILITY_SECRET: undefined });

    await expect(client.obtainToken()).resolves.toBeUndefined();
  });

  it("handles an obtainToken() rejection from the constructor via the guard's .catch(), without an unhandled rejection", async () => {
    const rejection = new Error('unexpected failure');
    const rejectedPromise = Promise.reject(rejection);
    jest.spyOn(FhirAuthenticationClient.prototype, 'obtainToken').mockReturnValue(rejectedPromise);

    createClient();

    // Await the same promise after the constructor has attached its rejection handler.
    // This verifies the handler's logging without relying on a process-wide
    // 'unhandledRejection' event.
    await rejectedPromise.catch(() => undefined);

    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Unhandled error obtaining initial Keycloak access_token'),
    );
    expect(loggerErrorSpy).toHaveBeenCalledWith(expect.stringContaining('unexpected failure'));
  });
});
