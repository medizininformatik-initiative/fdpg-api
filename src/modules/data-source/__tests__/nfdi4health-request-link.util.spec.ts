import {
  buildNfdi4HealthRequestLinkQuery,
  DEFAULT_NFDI4HEALTH_REQUEST_LINK_PREFIXES,
  parseNfdi4HealthRequestLinkPrefixes,
} from '../utils/nfdi4health-request-link.util';
import { EnvironmentValueError } from 'src/shared/utils/env-parse.util';

/** The query the sync sent before FDPG-26, when the address was written into the code. */
const QUERY_BEFORE_FDPG_26 =
  'resource.design.dataSharingPlan.requestData:(https\\:\\/\\/antrag.forschen-fuer-gesundheit.de\\/*)';

describe('nfdi4health-request-link.util', () => {
  describe('parseNfdi4HealthRequestLinkPrefixes', () => {
    it.each([undefined, null, '', '   ', ' \t '])('returns the default when the value is %p', (value) => {
      expect(parseNfdi4HealthRequestLinkPrefixes(value)).toEqual(['https://antrag.forschen-fuer-gesundheit.de/']);
    });

    it('returns a copy of the default, so a caller cannot change it', () => {
      const prefixes = parseNfdi4HealthRequestLinkPrefixes(undefined);
      prefixes.push('https://example.org/');

      expect(DEFAULT_NFDI4HEALTH_REQUEST_LINK_PREFIXES).toEqual(['https://antrag.forschen-fuer-gesundheit.de/']);
    });

    it('reads one address and trims it', () => {
      expect(parseNfdi4HealthRequestLinkPrefixes('  https://portal.example.org/apply/  ')).toEqual([
        'https://portal.example.org/apply/',
      ]);
    });

    it('reads several addresses in their order and keeps them as written', () => {
      expect(
        parseNfdi4HealthRequestLinkPrefixes(
          'https://antrag.forschen-fuer-gesundheit.de/, https://Portal.Example.org/Apply?x=1 ,http://localhost:8080/',
        ),
      ).toEqual([
        'https://antrag.forschen-fuer-gesundheit.de/',
        'https://Portal.Example.org/Apply?x=1',
        'http://localhost:8080/',
      ]);
    });

    it('drops a repeated address', () => {
      expect(parseNfdi4HealthRequestLinkPrefixes('https://a.example.org/, https://a.example.org/')).toEqual([
        'https://a.example.org/',
      ]);
    });

    it.each([
      ['a trailing comma', 'https://a.example.org/,', /entry 2 to hold an address/],
      ['a leading comma', ',https://a.example.org/', /entry 1 to hold an address/],
      ['two commas in a row', 'https://a.example.org/,,https://b.example.org/', /entry 2 to hold an address/],
      ['a blank entry', 'https://a.example.org/,   ', /entry 2 to hold an address/],
    ])('refuses %s', (_label, value, message) => {
      expect(() => parseNfdi4HealthRequestLinkPrefixes(value)).toThrow(message);
    });

    it.each([
      ['a space inside an address', 'https://a.example.org/my form', /entry 1 \(".*"\) to hold no space/],
      ['a character a URL cannot hold', 'https://a.example.org/<form>', /entry 1 \(".*"\) to hold no space/],
      ['a backslash', 'https://a.example.org\\form', /entry 1 \(".*"\) to hold no space/],
      ['text that is no address', 'antrag.forschen-fuer-gesundheit.de', /entry 1 \(".*"\) to be a valid web address/],
      ['a relative path', '/apply', /to be a valid web address/],
      ['another protocol', 'ftp://a.example.org/', /to start with https:\/\/ or http:\/\//],
      ['a mail address', 'mailto:office@example.org', /to start with https:\/\/ or http:\/\//],
      ['an address without slashes', 'https:a.example.org', /to start with https:\/\/ or http:\/\//],
      ['a second bad entry', 'https://a.example.org/, nonsense', /entry 2 \("nonsense"\) to be a valid web address/],
    ])('refuses %s', (_label, value, message) => {
      expect(() => parseNfdi4HealthRequestLinkPrefixes(value)).toThrow(message);
    });

    it('names the variable and the value in the error', () => {
      expect(() => parseNfdi4HealthRequestLinkPrefixes('nonsense')).toThrow(EnvironmentValueError);
      expect(() => parseNfdi4HealthRequestLinkPrefixes('nonsense')).toThrow(
        'Invalid value for NFDI4HEALTH_REQUEST_LINK_PREFIXES: received "nonsense".',
      );
    });
  });

  describe('buildNfdi4HealthRequestLinkQuery', () => {
    it('builds exactly the query from before FDPG-26 for the default', () => {
      expect(buildNfdi4HealthRequestLinkQuery(DEFAULT_NFDI4HEALTH_REQUEST_LINK_PREFIXES)).toBe(QUERY_BEFORE_FDPG_26);
    });

    it('joins several prefixes with OR', () => {
      expect(
        buildNfdi4HealthRequestLinkQuery(['https://antrag.forschen-fuer-gesundheit.de/', 'https://b.example.org/x/']),
      ).toBe(
        'resource.design.dataSharingPlan.requestData:(' +
          'https\\:\\/\\/antrag.forschen-fuer-gesundheit.de\\/* OR https\\:\\/\\/b.example.org\\/x\\/*)',
      );
    });

    it('escapes the search characters a URL may carry, so they match literally', () => {
      expect(buildNfdi4HealthRequestLinkQuery(['https://a.example.org:8443/f(1)?a=b&c=d+e!~[x]*'])).toBe(
        'resource.design.dataSharingPlan.requestData:(' +
          'https\\:\\/\\/a.example.org\\:8443\\/f\\(1\\)\\?a\\=b\\&c\\=d\\+e\\!\\~\\[x\\]\\**)',
      );
    });

    it('refuses an empty list', () => {
      expect(() => buildNfdi4HealthRequestLinkQuery([])).toThrow('At least one request-link prefix');
    });
  });
});
