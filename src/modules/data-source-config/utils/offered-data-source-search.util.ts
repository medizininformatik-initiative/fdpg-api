import type { OfferedDataSourceDto } from '../dto/data-source-config.dto';

/** What researchers may type into the search on page 1, at most (FDPG-27). */
export const OFFERED_SEARCH_MAX_LENGTH = 200;

/**
 * The search of page 1 (FDPG-27). The data-holder filter is applied by the page itself, so that it can count the
 * data holders over the answer (the prototype's agreed note 4).
 */
export interface OfferedDataSourceSearch {
  search?: string;
  titlesOnly?: boolean;
}

/** Case ignored; "ß" counts as "ss", so "STRASSE" and "Strasse" find "Straße". */
const normalize = (text: string): string => text.normalize('NFKC').toLocaleLowerCase('de').replace(/ß/g, 'ss');

/**
 * The words of a search, as plain text (NF-A23): split at white space, compared without regard to case. The input
 * never becomes a regular expression or a query operator, so `.*`, `$where` or `(` only ever find themselves.
 */
export const searchWords = (search: string | undefined): string[] =>
  normalize(search ?? '')
    .split(/\s+/)
    .filter((word) => !!word);

/** The titles of a data source: its short name, its name in both languages and the Hub record's titles. */
const titleTexts = (source: OfferedDataSourceDto): string[] => [
  source.shortName,
  source.name?.de,
  source.name?.en,
  ...(source.hubRecord?.titles ?? []).map((title) => title.value),
];

/**
 * Full text adds the description in both languages, the Hub record's descriptions, its keywords and the data
 * holders' names in both languages.
 */
const fullTexts = (source: OfferedDataSourceDto): string[] => [
  ...titleTexts(source),
  source.description?.de,
  source.description?.en,
  ...(source.hubRecord?.descriptions ?? []).map((description) => description.value),
  ...(source.hubRecord?.keywords ?? []),
  ...(source.dataHolders ?? []).flatMap((holder) => [holder.name?.de, holder.name?.en]),
];

/** True when every word occurs in the data source's titles, or with full text in any of its texts. */
export const matchesSearchWords = (source: OfferedDataSourceDto, words: string[], titlesOnly: boolean): boolean => {
  if (!words.length) {
    return true;
  }
  const texts = (titlesOnly ? titleTexts(source) : fullTexts(source)).filter((text) => !!text).map(normalize);
  return words.every((word) => texts.some((text) => text.includes(word)));
};

/** The data sources that match the search words. */
export const filterOfferedDataSources = (
  sources: OfferedDataSourceDto[],
  { search, titlesOnly }: OfferedDataSourceSearch,
): OfferedDataSourceDto[] => {
  const words = searchWords(search);
  return sources.filter((source) => matchesSearchWords(source, words, !!titlesOnly));
};
