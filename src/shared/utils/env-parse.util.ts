/**
 * Strict environment parsing for the antivirus configuration contract.
 *
 * An unparseable value fails startup naming the variable instead of silently falling back to the
 * default. The house idiom elsewhere maps anything that is not the literal 'true' to false, which
 * applied to AV_ENABLED would disable scanning without any signal.
 */
export class EnvironmentValueError extends Error {
  constructor(variableName: string, received: string, expectation: string) {
    super(`Invalid value for ${variableName}: received "${received}". Expected ${expectation}.`);
    this.name = 'EnvironmentValueError';
  }
}

/**
 * Accepts only 'true' and 'false', case-insensitively. '1', 'yes', 'on' and the empty string do not
 * parse. An absent value yields the default.
 */
export const parseBooleanEnv = (variableName: string, raw: string | undefined, defaultValue: boolean): boolean => {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }

  const normalized = String(raw).toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }

  throw new EnvironmentValueError(variableName, String(raw), "'true' or 'false' (case-insensitive)");
};

export interface IntegerBounds {
  min?: number;
  max?: number;
}

const boundsExpectation = ({ min, max }: IntegerBounds): string => {
  if (min !== undefined && max !== undefined) {
    return `a plain decimal integer between ${min} and ${max}`;
  }
  if (min !== undefined) {
    return `a plain decimal integer of at least ${min}`;
  }
  return `a plain decimal integer of at most ${max}`;
};

/**
 * Accepts plain decimal integers only, within the bounds when given. An absent value yields the
 * default. A value outside the bounds is a deployment mistake rather than a preference: a port of
 * zero, or a deadline of zero, cannot do what the setting exists for.
 */
export const parseIntegerEnv = (
  variableName: string,
  raw: string | undefined,
  defaultValue: number,
  bounds: IntegerBounds = {},
): number => {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }

  const value = String(raw);
  if (!/^\d+$/.test(value)) {
    throw new EnvironmentValueError(variableName, value, 'a plain decimal integer');
  }

  const parsed = Number.parseInt(value, 10);
  const { min, max } = bounds;
  if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
    throw new EnvironmentValueError(variableName, value, boundsExpectation(bounds));
  }

  return parsed;
};

/**
 * A hostname or IP address. An absent value yields the default. A value that is present but empty,
 * whitespace-only, or carries whitespace or a path separator fails startup: silently falling back
 * to the default would point scans at a host nobody configured, which is worse than not starting.
 * Surrounding whitespace is trimmed, because an environment file carries it by accident.
 */
export const parseHostEnv = (variableName: string, raw: string | undefined, defaultValue: string): string => {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }

  const value = String(raw).trim();
  if (value === '' || /[\s/]/.test(value)) {
    throw new EnvironmentValueError(variableName, String(raw), 'a non-empty hostname or IP address');
  }

  return value;
};
