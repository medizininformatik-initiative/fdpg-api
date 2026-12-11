const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/g;

export const LOG_VALUE_MAX_LENGTH = 256;

/**
 * Makes an untrusted value safe to interpolate into a log line.
 *
 * Uploaded filenames are re-decoded from latin1 by the multer file filter and can therefore carry
 * CR, LF and other control characters, which would otherwise forge additional log records. Daemon
 * replies are equally untrusted. Control characters are replaced rather than dropped so the
 * presence of an injection attempt stays visible, and the value is capped so a hostile input
 * cannot flood the log.
 */
export const sanitizeForLog = (value: unknown, maxLength: number = LOG_VALUE_MAX_LENGTH): string => {
  if (value === undefined || value === null) {
    return '';
  }

  const escaped = String(value).replace(CONTROL_CHARACTERS, '?');

  return escaped.length > maxLength ? `${escaped.slice(0, maxLength)}…[truncated]` : escaped;
};
