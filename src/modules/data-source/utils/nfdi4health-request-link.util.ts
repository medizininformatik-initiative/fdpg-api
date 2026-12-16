import { EnvironmentValueError } from 'src/shared/utils/env-parse.util';

/** The environment variable that lists the accepted addresses of a Hub record's request link (FDPG-26). */
export const NFDI4HEALTH_REQUEST_LINK_PREFIXES_ENV = 'NFDI4HEALTH_REQUEST_LINK_PREFIXES';

/** Used when the variable is missing or blank: the only address the sync accepted before FDPG-26. */
export const DEFAULT_NFDI4HEALTH_REQUEST_LINK_PREFIXES: readonly string[] = [
  'https://antrag.forschen-fuer-gesundheit.de/',
];

/** The Hub record field that holds the link to the application portal. */
const REQUEST_LINK_FIELD = 'resource.design.dataSharingPlan.requestData';

/**
 * Characters a URL never carries unencoded. A prefix holding one is a typing error, and some of them
 * (`<`, `>`) cannot be escaped in the Hub's search syntax at all.
 */
const FORBIDDEN_CHARACTERS = /[\s<>"{}|\\^`]/;

/**
 * Search-syntax characters that can occur in a URL and must be escaped to match literally.
 * `-` and `.` are left as they are: inside a term they are plain characters, and a prefix always starts
 * with `http`, so the query for the default address stays exactly as it was before FDPG-26.
 */
const QUERY_SPECIAL_CHARACTERS = /[+!()[\]~*?:/&=]/g;

/**
 * Reads the accepted request-link prefixes from the raw variable value.
 *
 * A missing or blank value gives the default. Otherwise the value is split on commas and each entry is
 * trimmed. Duplicates are dropped. Every entry must be an absolute `http` or `https` address.
 *
 * @throws EnvironmentValueError naming the variable, the value and the entry when an entry is empty or not a
 * valid address. A bad list must stop the API from starting: a complete sync marks every record outside the
 * list as withdrawn, so silently dropping an entry would withdraw the records that use it.
 */
export const parseNfdi4HealthRequestLinkPrefixes = (rawValue: string | undefined | null): string[] => {
  if (rawValue === undefined || rawValue === null || rawValue.trim() === '') {
    return [...DEFAULT_NFDI4HEALTH_REQUEST_LINK_PREFIXES];
  }

  const prefixes: string[] = [];
  rawValue.split(',').forEach((rawEntry, index) => {
    const entry = rawEntry.trim();
    const position = `entry ${index + 1}`;
    const refusal = (expectation: string) =>
      new EnvironmentValueError(NFDI4HEALTH_REQUEST_LINK_PREFIXES_ENV, rawValue, `${position} ${expectation}`);

    if (entry === '') {
      throw refusal('to hold an address; separate the addresses with single commas, with no comma at the start or end');
    }
    if (FORBIDDEN_CHARACTERS.test(entry)) {
      throw refusal(`("${entry}") to hold no space and no character that a web address cannot contain`);
    }

    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw refusal(`("${entry}") to be a valid web address`);
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !/^https?:\/\/[^/]/i.test(entry)) {
      throw refusal(`("${entry}") to start with https:// or http:// followed by a host name`);
    }

    if (!prefixes.includes(entry)) {
      prefixes.push(entry);
    }
  });

  return prefixes;
};

/** Escapes one prefix for the Hub's search syntax and appends the wildcard that makes it a prefix match. */
const toPrefixTerm = (prefix: string): string => `${prefix.replace(QUERY_SPECIAL_CHARACTERS, '\\$&')}*`;

/**
 * Builds the Hub search query that returns the records whose request link starts with one of the prefixes.
 * For the default prefix it returns exactly the query used before FDPG-26.
 */
export const buildNfdi4HealthRequestLinkQuery = (prefixes: readonly string[]): string => {
  if (prefixes.length === 0) {
    throw new Error('At least one request-link prefix is needed to query the Hub.');
  }
  return `${REQUEST_LINK_FIELD}:(${prefixes.map(toPrefixTerm).join(' OR ')})`;
};
