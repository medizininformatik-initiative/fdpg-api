import {
  hasResponsibleAnswer,
  hasText,
  isAbbreviationLeftEmpty,
  isConfiguredApplication,
  mustValidateResponsible,
} from '../optional-basic-fields.util';

const configured = { configuredDataSources: [{ key: 'GEMTEX' }] };
const mii = { configuredDataSources: [] };

describe('optional basic fields of a configured application (FDPG-7)', () => {
  it('calls an application configured only when it holds a configured data source', () => {
    expect(isConfiguredApplication(configured)).toBe(true);
    expect(isConfiguredApplication(mii)).toBe(false);
    expect(isConfiguredApplication({})).toBe(false);
    expect(isConfiguredApplication({ configuredDataSources: null })).toBe(false);
    expect(isConfiguredApplication(undefined)).toBe(false);
  });

  it('counts only strings with a visible character as text', () => {
    expect(hasText('A')).toBe(true);
    expect(hasText('  ')).toBe(false);
    expect(hasText('')).toBe(false);
    expect(hasText(undefined)).toBe(false);
    expect(hasText(12)).toBe(false);
  });

  describe('isAbbreviationLeftEmpty', () => {
    it.each([undefined, null, '', '   '])('is true for a configured application with %p', (projectAbbreviation) => {
      expect(isAbbreviationLeftEmpty({ ...configured, projectAbbreviation })).toBe(true);
    });

    it('is false for a configured application with an abbreviation', () => {
      expect(isAbbreviationLeftEmpty({ ...configured, projectAbbreviation: 'HEART' })).toBe(false);
    });

    it('is never true for MII, which keeps the abbreviation required', () => {
      expect(isAbbreviationLeftEmpty({ ...mii, projectAbbreviation: '' })).toBe(false);
      expect(isAbbreviationLeftEmpty({ projectAbbreviation: undefined })).toBe(false);
    });
  });

  describe('hasResponsibleAnswer', () => {
    const empty = {
      projectResponsibility: { applicantIsProjectResponsible: false },
      researcher: { firstName: '', email: '  ' },
      institute: { country: 'DE' },
      participantCategory: { category: 'DATA_AND_BIOSAMPLE_RECEIVER' },
    };

    it('finds no answer in a block the researcher did not touch: country and category are filled in for them', () => {
      expect(hasResponsibleAnswer(empty)).toBe(false);
      expect(hasResponsibleAnswer(undefined)).toBe(false);
      expect(hasResponsibleAnswer({})).toBe(false);
    });

    it('finds the answer "the applicant is responsible"', () => {
      expect(hasResponsibleAnswer({ projectResponsibility: { applicantIsProjectResponsible: true } })).toBe(true);
    });

    it.each(['title', 'firstName', 'lastName', 'affiliation', 'email'])('finds a typed-in researcher %s', (key) => {
      expect(hasResponsibleAnswer({ ...empty, researcher: { [key]: 'x' } })).toBe(true);
    });

    it.each(['miiLocation', 'name', 'streetAddress', 'houseNumber', 'postalCode', 'city', 'email'])(
      'finds a typed-in institute %s',
      (key) => {
        expect(hasResponsibleAnswer({ ...empty, institute: { country: 'DE', [key]: 'x' } })).toBe(true);
      },
    );
  });

  describe('mustValidateResponsible', () => {
    it('always checks the block for MII, even empty', () => {
      expect(mustValidateResponsible({ ...mii, projectResponsible: undefined })).toBe(true);
    });

    it('skips an unanswered block of a configured application and checks an answered one', () => {
      expect(mustValidateResponsible({ ...configured, projectResponsible: undefined })).toBe(false);
      expect(mustValidateResponsible({ ...configured, projectResponsible: { researcher: { lastName: 'Roe' } } })).toBe(
        true,
      );
    });
  });
});
