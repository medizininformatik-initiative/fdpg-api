import { OfferedDataSourceDto } from '../dto/data-source-config.dto';
import { DataSourceConfigStatus, VariableMethod } from '../enum/data-source-config.enum';
import { filterOfferedDataSources, matchesSearchWords, searchWords } from '../utils/offered-data-source-search.util';

const HOLDER_A = '65a000000000000000000001';
const HOLDER_B = '65a000000000000000000002';

const source = (key: string, extra: Partial<OfferedDataSourceDto> = {}): OfferedDataSourceDto => ({
  key,
  shortName: key,
  name: { de: `${key}-Kohorte`, en: `${key} cohort` },
  variableMethod: VariableMethod.A,
  formVersion: 1,
  status: DataSourceConfigStatus.Active,
  dataHolders: [{ _id: HOLDER_A, name: { en: 'Holder A' } }],
  ...extra,
});

const GEMTEX = source('GEMTEX', {
  shortName: 'GeMTeX',
  name: { de: 'Medizinische Texte', en: 'Medical texts' },
  description: { de: 'Sprachmodelle für klinische Texte', en: 'Language models for clinical text' },
  dataHolders: [
    { _id: HOLDER_A, name: { en: 'Holder A' } },
    { _id: HOLDER_B, name: { en: 'Holder B' } },
  ],
});
const DIFE = source('DIFE', {
  shortName: 'EPIC',
  name: { de: 'EPIC-Potsdam', en: 'EPIC-Potsdam' },
  hubRecord: {
    externalIdentifier: 'nfdi4health-9',
    titles: [{ language: 'en', value: 'European Prospective Investigation into Cancer' }],
    descriptions: [{ language: 'de', value: 'Ernährung und chronische Krankheiten (Jahr 1994)' }],
    keywords: ['nutrition', 'C++ [cohort]'],
  },
});
const ALL = [GEMTEX, DIFE];
const keys = (list: OfferedDataSourceDto[]) => list.map((entry) => entry.key);

describe('the search of page 1 (FDPG-27)', () => {
  describe('searchWords', () => {
    it('splits plain text at white space and ignores case', () => {
      expect(searchWords('  Nutrition\tCOHORT \n')).toEqual(['nutrition', 'cohort']);
    });

    it('has no words for an empty or missing search', () => {
      expect(searchWords('')).toEqual([]);
      expect(searchWords('   ')).toEqual([]);
      expect(searchWords(undefined)).toEqual([]);
    });
  });

  describe('full text', () => {
    it('lists everything without a search', () => {
      expect(keys(filterOfferedDataSources(ALL, {}))).toEqual(['GEMTEX', 'DIFE']);
      expect(keys(filterOfferedDataSources(ALL, { search: '  ' }))).toEqual(['GEMTEX', 'DIFE']);
    });

    it('finds the short name, the name in either language and the Hub record title', () => {
      expect(keys(filterOfferedDataSources(ALL, { search: 'gemtex' }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'medizinische' }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'MEDICAL' }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'prospective' }))).toEqual(['DIFE']);
    });

    it('finds the description, the Hub record description and the keywords', () => {
      expect(keys(filterOfferedDataSources(ALL, { search: 'language models' }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'Sprachmodelle' }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'ernährung' }))).toEqual(['DIFE']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'nutrition' }))).toEqual(['DIFE']);
    });

    it('needs every word, in any of the texts', () => {
      expect(keys(filterOfferedDataSources(ALL, { search: 'epic nutrition' }))).toEqual(['DIFE']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'epic language' }))).toEqual([]);
    });

    it('finds nothing when no text matches', () => {
      expect(filterOfferedDataSources(ALL, { search: 'zebrafish' })).toEqual([]);
    });

    it('does not search the key itself, which researchers do not see', () => {
      expect(
        filterOfferedDataSources([source('XKEY', { shortName: 'Short', name: { en: 'Name' } })], { search: 'xkey' }),
      ).toEqual([]);
    });
  });

  describe('titles only', () => {
    it('leaves descriptions and keywords out', () => {
      expect(filterOfferedDataSources(ALL, { search: 'nutrition', titlesOnly: true })).toEqual([]);
      expect(filterOfferedDataSources(ALL, { search: 'language', titlesOnly: true })).toEqual([]);
    });

    it('still finds the short name, the name and the Hub record title', () => {
      expect(keys(filterOfferedDataSources(ALL, { search: 'texte', titlesOnly: true }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'cancer', titlesOnly: true }))).toEqual(['DIFE']);
    });
  });

  describe("data holders' names", () => {
    it('finds a data source by the name of one of its data holders, in either language, with full text', () => {
      const bilingual = source('BILINGUAL', {
        dataHolders: [{ _id: HOLDER_B, name: { de: 'Uniklinik Ulm', en: 'Ulm hospital' } }],
      });
      expect(keys(filterOfferedDataSources(ALL, { search: 'holder b' }))).toEqual(['GEMTEX']);
      expect(keys(filterOfferedDataSources(ALL, { search: 'holder a' }))).toEqual(['GEMTEX', 'DIFE']);
      expect(keys(filterOfferedDataSources([bilingual], { search: 'uniklinik' }))).toEqual(['BILINGUAL']);
      expect(keys(filterOfferedDataSources([bilingual], { search: 'hospital' }))).toEqual(['BILINGUAL']);
    });

    it('leaves the data holders out with "titles only"', () => {
      expect(filterOfferedDataSources(ALL, { search: 'holder', titlesOnly: true })).toEqual([]);
    });
  });

  describe('German spelling', () => {
    const GERMAN = [
      source('AERZTE', {
        name: { de: 'Ärzte-Studie', en: 'Physicians study' },
        description: { de: 'Daten aus der Hauptstraße' },
        dataHolders: [],
      }),
      source('STRASSE', { name: { de: 'STRASSENVERKEHR', en: 'Road traffic' }, dataHolders: [] }),
    ];

    it('ignores case for umlauts in both directions', () => {
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'ÄRZTE' }))).toEqual(['AERZTE']);
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'ärzte' }))).toEqual(['AERZTE']);
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'A\u0308rzte' }))).toEqual(['AERZTE']);
    });

    it('treats ß as ss, so either spelling finds the other', () => {
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'HAUPTSTRASSE' }))).toEqual(['AERZTE']);
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'hauptstrasse' }))).toEqual(['AERZTE']);
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'straßenverkehr' }))).toEqual(['STRASSE']);
      expect(keys(filterOfferedDataSources(GERMAN, { search: 'STRAẞE' }))).toEqual(['AERZTE', 'STRASSE']);
    });
  });

  describe('special characters and regular-expression syntax (NF-A23)', () => {
    it.each([
      '.*',
      '.',
      '^',
      '$',
      '|',
      '\\',
      '(',
      ')',
      '[',
      ']',
      '{',
      '}',
      '?',
      '+',
      '\\d+',
      '(?=a)',
      '[a-z]+',
      'a{1000000}',
    ])('treats %p as plain text and finds nothing that lacks it', (input) => {
      expect(() => filterOfferedDataSources(ALL, { search: input })).not.toThrow();
      expect(filterOfferedDataSources([GEMTEX], { search: input })).toEqual([]);
    });

    it.each(['$where', '{"$ne": null}', "' OR 1=1 --", '<script>alert(1)</script>', '%', '_', '*'])(
      'treats %p as plain text, not as a query operator',
      (input) => {
        expect(filterOfferedDataSources(ALL, { search: input })).toEqual([]);
      },
    );

    it('finds the literal text when a data source has it', () => {
      expect(keys(filterOfferedDataSources(ALL, { search: 'c++' }))).toEqual(['DIFE']);
      expect(keys(filterOfferedDataSources(ALL, { search: '[cohort]' }))).toEqual(['DIFE']);
      expect(keys(filterOfferedDataSources(ALL, { search: '(Jahr 1994)' }))).toEqual(['DIFE']);
    });
  });

  describe('matchesSearchWords', () => {
    it('matches everything without words and copes with missing texts', () => {
      const bare = { ...source('BARE'), name: undefined, description: undefined, hubRecord: undefined };
      expect(matchesSearchWords(bare, [], false)).toBe(true);
      expect(matchesSearchWords(bare, ['bare'], false)).toBe(true);
      expect(matchesSearchWords(bare, ['cohort'], true)).toBe(false);
    });
  });
});
