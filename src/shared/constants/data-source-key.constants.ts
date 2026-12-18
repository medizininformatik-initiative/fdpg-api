import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';

/**
 * Key of a configured data source: 2 to 12 capital letters, digits or "_", starting with a letter.
 * The key matches the value in the Keycloak attribute `assignedDataSources`. Admin can change it while the data
 * source is "In setup"; from the first switch-on it never changes (F1).
 */
export const DATA_SOURCE_KEY_REGEX = /^[A-Z][A-Z0-9_]{1,11}$/;

/**
 * Keys a configured data source can never use: only MII, which stays built into the code.
 * `DIFE` is not reserved: the configured DIfE uses it (PHASE1-RULES decision 2). Old DIfE applications hold
 * `DIFE` in `selectedDataSources`, a configured one in `configuredDataSources`, so the field tells them apart.
 */
export const RESERVED_DATA_SOURCE_KEYS: readonly string[] = [PlatformIdentifier.Mii];

/**
 * Key of the configured DIfE (PHASE1-RULES decision 2). It equals the stored value of the retired built-in DIfE
 * (`PlatformIdentifier.LegacyDife`), which is why old and new are told apart by the field, never by the key.
 */
export const CONFIGURED_DIFE_KEY = 'DIFE';

/**
 * Health Study Hub records with a fixed meaning, by external identifier: the built-in MII, or the key the record's
 * data source gets. The MII record can never become a configured data source. EPIC-Potsdam is the record behind
 * DIfE: it becomes the configured DIfE, and creating it suggests the key `DIFE`.
 */
export const BUILT_IN_HUB_RECORDS: Readonly<Record<string, string>> = {
  'nfdi4health-29863': PlatformIdentifier.Mii,
  'nfdi4health-9': CONFIGURED_DIFE_KEY,
};

/** Upper-cases and trims a key taken from a route or a body. */
export const normalizeDataSourceKey = (raw: unknown): string =>
  typeof raw === 'string' ? raw.trim().toUpperCase() : '';

/**
 * The keys in a Keycloak `assignedDataSources` value: one string, or a list of strings, of keys separated by ";".
 * Trimmed, upper-cased, without repeats.
 */
export const parseAssignedDataSources = (raw: unknown): string[] => {
  const values = Array.isArray(raw) ? raw : [raw];
  const keys = values
    .filter((value): value is string => typeof value === 'string')
    .flatMap((value) => value.split(';'))
    .map(normalizeDataSourceKey)
    .filter(Boolean);
  return [...new Set(keys)];
};
