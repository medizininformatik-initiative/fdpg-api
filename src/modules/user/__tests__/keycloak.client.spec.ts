import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { trace } from '@opentelemetry/api';
import axios from 'axios';
import { KeycloakClient } from '../keycloak.client';

describe('KeycloakClient', () => {
  const baseConfig: Record<string, string | undefined> = {
    KEYCLOAK_HOST: 'https://keycloak.example.com',
    KEYCLOAK_REALM: 'realm',
    KEYCLOAK_CLIENT_ID: 'client-id',
    KEYCLOAK_CLIENT_SECRET: 'super-secret-value',
  };

  let fakeAxiosInstance: {
    post: jest.Mock;
    interceptors: { request: { use: jest.Mock }; response: { use: jest.Mock } };
  };
  let setTimeoutSpy: jest.SpyInstance;
  let loggerErrorSpy: jest.SpyInstance;

  // obtainToken() is private and started unawaited by the constructor, so tests drive it
  // through construction and then let the pending microtasks settle.
  const flushAsyncWork = () => new Promise((resolve) => setImmediate(resolve));

  const loggedMessages = () => loggerErrorSpy.mock.calls.map((call) => call[0]).join('\n');

  function createClient(overrides: Record<string, string | undefined> = {}): KeycloakClient {
    const values = { ...baseConfig, ...overrides };
    const configService = {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;

    return new KeycloakClient(configService);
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
    // Stub setTimeout because obtainToken() schedules another refresh after each call,
    // preventing real timers and recursive network calls during the test.
    setTimeoutSpy = jest.spyOn(global, 'setTimeout').mockImplementation(() => 0 as any);
    loggerErrorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('constructs and fetches a token without throwing when the client secret is configured (regression)', async () => {
    fakeAxiosInstance.post.mockResolvedValue({ data: { access_token: 'abc', expires_in: 60 } });

    expect(() => createClient()).not.toThrow();

    // Flush the microtask queue so the constructor's unawaited obtainToken() call settles.
    await Promise.resolve();
    await Promise.resolve();

    expect(setTimeoutSpy).toHaveBeenCalled();
  });

  it('does not throw during construction when KEYCLOAK_CLIENT_SECRET is undefined', async () => {
    const error: any = new Error('invalid_client');
    error.response = { status: 401, statusText: 'Unauthorized', data: { error_description: 'invalid_client' } };
    fakeAxiosInstance.post.mockRejectedValue(error);

    expect(() => createClient({ KEYCLOAK_CLIENT_SECRET: undefined })).not.toThrow();

    await Promise.resolve();
    await Promise.resolve();
  });

  it('does not throw when the error response body holds a BigInt that JSON.stringify rejects', async () => {
    const error: any = new Error('request failed');
    error.response = {
      status: 503,
      statusText: 'Service Unavailable',
      data: { error_description: 'unavailable', traceId: BigInt(42) },
    };
    fakeAxiosInstance.post.mockRejectedValue(error);

    expect(() => createClient()).not.toThrow();
    await flushAsyncWork();

    expect(loggedMessages()).toContain('503');
    expect(loggedMessages()).toContain('unavailable');
  });

  it('does not throw when the error response body is circular', async () => {
    const error: any = new Error('circular');
    error.response = { status: 500, statusText: 'Internal Server Error', data: {} };
    error.response.data.self = error.response.data;
    fakeAxiosInstance.post.mockRejectedValue(error);

    expect(() => createClient()).not.toThrow();
    await flushAsyncWork();

    expect(loggedMessages()).toContain('500');
  });

  it('falls back to a minimal log when summarizing the error itself throws', async () => {
    const hostileError = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'response') {
            throw new Error('summarizing exploded via a hostile getter');
          }
          return undefined;
        },
      },
    );
    fakeAxiosInstance.post.mockRejectedValue(hostileError);

    expect(() => createClient()).not.toThrow();
    await flushAsyncWork();

    expect(loggedMessages()).toContain('error details could not be logged');
  });

  it('preserves the network error code in the bounded log output', async () => {
    const error: any = new Error('connect ECONNREFUSED 127.0.0.1:443');
    error.code = 'ECONNREFUSED';
    fakeAxiosInstance.post.mockRejectedValue(error);

    createClient();
    await flushAsyncWork();

    expect(loggedMessages()).toContain('ECONNREFUSED');
  });

  it('logs only the bounded summary, never the request config carrying the client secret', async () => {
    const error: any = new Error('boom');
    error.response = { status: 500, statusText: 'Internal Server Error', data: { error_description: 'boom' } };
    error.config = { data: 'client_id=client-id&client_secret=super-secret-value&grant_type=client_credentials' };
    fakeAxiosInstance.post.mockRejectedValue(error);

    createClient();
    await flushAsyncWork();

    expect(loggedMessages()).not.toContain('super-secret-value');
  });

  it('ends the span even when recordException throws, so the span is not leaked', async () => {
    const span = {
      recordException: jest.fn(() => {
        throw new Error('span exporter unavailable');
      }),
      setStatus: jest.fn(),
      end: jest.fn(),
    };
    jest.spyOn(trace, 'getTracer').mockReturnValue({ startSpan: () => span } as any);

    const error: any = new Error('boom');
    error.response = { status: 500, statusText: 'Internal Server Error', data: { error_description: 'boom' } };
    fakeAxiosInstance.post.mockRejectedValue(error);

    expect(() => createClient()).not.toThrow();
    await flushAsyncWork();

    expect(span.end).toHaveBeenCalledTimes(1);
    expect(loggedMessages()).toContain('error details could not be logged');
  });
});
