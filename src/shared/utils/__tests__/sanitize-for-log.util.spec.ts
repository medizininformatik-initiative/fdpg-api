import { LOG_VALUE_MAX_LENGTH, sanitizeForLog } from '../sanitize-for-log.util';

describe('sanitizeForLog', () => {
  it('replaces CR and LF so a filename cannot forge a second log record', () => {
    const result = sanitizeForLog('invoice.pdf\r\nERROR attacker-controlled line');

    expect(result).not.toContain('\n');
    expect(result).not.toContain('\r');
    expect(result).toContain('invoice.pdf');
  });

  it('replaces other control characters', () => {
    expect(sanitizeForLog('a\u0000b\u001bc')).toBe('a?b?c');
  });

  it('caps the length and marks the value as truncated', () => {
    const result = sanitizeForLog('x'.repeat(LOG_VALUE_MAX_LENGTH + 100));

    expect(result).toContain('[truncated]');
    expect(result.length).toBeLessThan(LOG_VALUE_MAX_LENGTH + 20);
  });

  it('honours an explicit bound', () => {
    expect(sanitizeForLog('abcdef', 3)).toBe('abc…[truncated]');
  });

  it('leaves an ordinary value unchanged', () => {
    expect(sanitizeForLog('report 2026.pdf')).toBe('report 2026.pdf');
  });

  it('renders an absent value as an empty string', () => {
    expect(sanitizeForLog(undefined)).toBe('');
    expect(sanitizeForLog(null)).toBe('');
  });
});
