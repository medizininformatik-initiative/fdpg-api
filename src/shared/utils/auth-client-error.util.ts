export interface AuthClientErrorSummary {
  status: number | string;
  name: string;
  message: string;
  code?: string;
}

/**
 * Bounded, throw-safe summary of a caught authentication/token-request error (typically an
 * axios error), safe to log. Deliberately excludes the request config/headers/body so
 * client secrets are never written to logs.
 */
export function describeAuthError(error: any, fallbackMessage: string): AuthClientErrorSummary {
  const status = error?.response?.status ?? 500;
  const name = error?.response?.statusText ?? error?.name ?? 'Token Error';
  const message = error?.response?.data?.error_description ?? error?.message ?? fallbackMessage;
  const code = typeof error?.code === 'string' ? error.code : undefined;

  return code ? { status, name, message, code } : { status, name, message };
}

/**
 * JSON.stringify throws on BigInt and on circular references. Logging must never throw
 * inside an already-failing error path, so fall back to a safe placeholder instead.
 *
 * JSON.stringify can also return `undefined` (not a string) for inputs such as `undefined`,
 * functions, or symbols, despite its TypeScript typings claiming a `string` return — guard
 * against that so this function's return type is actually always a string.
 */
export function safeStringify(value: unknown): string {
  try {
    const result = JSON.stringify(value, (_key, val) => (typeof val === 'bigint' ? val.toString() : val));
    return result === undefined ? 'undefined' : result;
  } catch {
    return '[unserializable error details]';
  }
}

/** Masks a secret for logging/tracing attributes, tolerating an unset value. */
export function maskSecret(secret: string | undefined): string {
  if (!secret) {
    return '*******';
  }

  return '*******' + secret.slice(secret.length - 2);
}
