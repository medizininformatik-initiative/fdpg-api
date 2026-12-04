import { describeAuthError, maskSecret, safeStringify } from '../auth-client-error.util';

describe('auth-client-error.util', () => {
  describe('safeStringify', () => {
    it('serializes BigInt values instead of throwing', () => {
      expect(() => JSON.stringify({ x: BigInt(1) })).toThrow();

      expect(safeStringify({ x: BigInt(42) })).toBe('{"x":"42"}');
    });

    it('falls back to a placeholder instead of throwing on circular references', () => {
      const value: any = {};
      value.self = value;

      expect(safeStringify(value)).toBe('[unserializable error details]');
    });

    it('stringifies ordinary values normally', () => {
      expect(safeStringify({ a: 1, b: 'two' })).toBe('{"a":1,"b":"two"}');
    });

    it('returns a string (not undefined) when called with undefined', () => {
      // JSON.stringify(undefined) returns the actual value `undefined`, not a string, despite
      // its TypeScript typings claiming a `string` return.
      expect(JSON.stringify(undefined)).toBeUndefined();

      const result = safeStringify(undefined);
      expect(typeof result).toBe('string');
      expect(result).toBe('undefined');
    });

    it('returns a string (not undefined) when JSON.stringify would itself resolve to undefined', () => {
      // Functions (and symbols) also serialize to the actual value `undefined` at the top level.
      const fn = () => undefined;
      expect(JSON.stringify(fn)).toBeUndefined();

      const result = safeStringify(fn);
      expect(typeof result).toBe('string');
      expect(result).toBe('undefined');
    });
  });

  describe('describeAuthError', () => {
    it('extracts status/name/message from an axios-shaped error response', () => {
      const error = {
        response: { status: 401, statusText: 'Unauthorized', data: { error_description: 'invalid_client' } },
      };

      expect(describeAuthError(error, 'fallback')).toEqual({
        status: 401,
        name: 'Unauthorized',
        message: 'invalid_client',
      });
    });

    it('falls back to the error name/message when there is no axios response', () => {
      const error = new Error('ECONNREFUSED');

      expect(describeAuthError(error, 'fallback')).toEqual({
        status: 500,
        name: 'Error',
        message: 'ECONNREFUSED',
      });
    });

    it('falls back to the given fallback message when nothing else is available', () => {
      expect(describeAuthError({}, 'fallback message')).toEqual({
        status: 500,
        name: 'Token Error',
        message: 'fallback message',
      });
    });

    it('preserves a string error.code (e.g. ECONNREFUSED/ETIMEDOUT) when present', () => {
      const error: any = new Error('timeout of 5000ms exceeded');
      error.code = 'ETIMEDOUT';

      expect(describeAuthError(error, 'fallback')).toEqual({
        status: 500,
        name: 'Error',
        message: 'timeout of 5000ms exceeded',
        code: 'ETIMEDOUT',
      });
    });

    it('omits the code field when error.code is not a string', () => {
      const error: any = new Error('boom');
      error.code = 12345;

      expect(describeAuthError(error, 'fallback').code).toBeUndefined();
    });
  });

  describe('maskSecret', () => {
    it('masks all but the last two characters of a secret', () => {
      expect(maskSecret('super-secret-value')).toBe('*******ue');
    });

    it('returns a fixed mask without throwing when the secret is undefined', () => {
      expect(maskSecret(undefined)).toBe('*******');
    });

    it('returns a fixed mask without throwing when the secret is an empty string', () => {
      expect(maskSecret('')).toBe('*******');
    });
  });
});
