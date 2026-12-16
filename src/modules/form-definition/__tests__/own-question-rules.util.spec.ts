import { FormElementType } from '../enum/form-definition.enum';
import { normalizeBasicFields } from '../utils/basic-field-rules.util';
import {
  checkOwnQuestions,
  FIELDS_PER_PAGE_WARNING,
  orderElements,
  OwnQuestionProblemCode,
} from '../utils/own-question-rules.util';

const question = (fieldId: string, page: number, label: { de?: string; en?: string } = { de: 'Ziel', en: 'Aim' }) => ({
  fieldId,
  page,
  order: 0,
  type: FormElementType.ShortText,
  label,
  retired: false,
});

describe('own-question rules (FDPG-9)', () => {
  describe('orderElements', () => {
    it('sorts by page, then by order', () => {
      const ordered = orderElements([
        { fieldId: 'c', page: 6, order: 0 },
        { fieldId: 'b', page: 5, order: 1 },
        { fieldId: 'a', page: 5, order: 0 },
      ]);
      expect(ordered.map((e) => e.fieldId)).toEqual(['a', 'b', 'c']);
    });

    it('numbers the questions 0, 1, 2 on each page', () => {
      const ordered = orderElements([
        { fieldId: 'a', page: 5, order: 10 },
        { fieldId: 'b', page: 5, order: 30 },
        { fieldId: 'c', page: 6, order: 7 },
      ]);
      expect(ordered.map((e) => [e.fieldId, e.order])).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 0],
      ]);
    });

    it('keeps the sent order for equal positions', () => {
      const ordered = orderElements([
        { fieldId: 'first', page: 5, order: 0 },
        { fieldId: 'second', page: 5, order: 0 },
      ]);
      expect(ordered.map((e) => e.fieldId)).toEqual(['first', 'second']);
    });

    it('moves a question up when "Move up" swaps the positions', () => {
      const ordered = orderElements([
        { fieldId: 'a', page: 5, order: 1 },
        { fieldId: 'b', page: 5, order: 0 },
      ]);
      expect(ordered.map((e) => e.fieldId)).toEqual(['b', 'a']);
    });

    it('keeps the other properties', () => {
      const [element] = orderElements([{ ...question('a', 5), retired: true }]);
      expect(element).toEqual(
        expect.objectContaining({ fieldId: 'a', retired: true, label: { de: 'Ziel', en: 'Aim' } }),
      );
    });
  });

  describe('checkOwnQuestions', () => {
    it('finds nothing in labelled questions', () => {
      expect(checkOwnQuestions([question('a', 5)])).toEqual({ errors: [], warnings: [] });
    });

    it('reports a question without any label as an error', () => {
      expect(checkOwnQuestions([question('a', 5, { de: ' ', en: '' })]).errors).toEqual([
        { code: OwnQuestionProblemCode.LabelMissing, fieldId: 'a', page: 5 },
      ]);
    });

    it('warns about a label missing in one language and names that language', () => {
      const result = checkOwnQuestions([question('a', 5, { de: 'Ziel' }), question('b', 6, { en: 'Aim' })]);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([
        { code: OwnQuestionProblemCode.LabelLanguageMissing, fieldId: 'a', page: 5, params: { language: 'en' } },
        { code: OwnQuestionProblemCode.LabelLanguageMissing, fieldId: 'b', page: 6, params: { language: 'de' } },
      ]);
    });

    it('does not check retired questions', () => {
      const retired = { ...question('a', 5, {}), retired: true };
      expect(checkOwnQuestions([retired, question('b', 5)]).errors).toEqual([]);
    });

    it('allows any number of questions but warns above the page limit', () => {
      const many = Array.from({ length: FIELDS_PER_PAGE_WARNING + 1 }, (_, i) => question(`q${i}`, 3));
      const result = checkOwnQuestions(many);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([
        {
          code: OwnQuestionProblemCode.PageOverLimit,
          page: 3,
          params: { count: FIELDS_PER_PAGE_WARNING + 1, limit: FIELDS_PER_PAGE_WARNING },
        },
      ]);
    });

    it('does not warn at exactly the limit', () => {
      const atLimit = Array.from({ length: FIELDS_PER_PAGE_WARNING }, (_, i) => question(`q${i}`, 3));
      expect(checkOwnQuestions(atLimit).warnings).toEqual([]);
    });

    it('counts the basic fields switched on for the page', () => {
      // Researchers fill six basic fields on page 6; with all on, 10 own questions make 16 fields.
      const basicFields = normalizeBasicFields();
      const own = Array.from({ length: 10 }, (_, i) => question(`q${i}`, 6));
      expect(checkOwnQuestions(own, basicFields).warnings.map((w) => w.code)).toEqual([
        OwnQuestionProblemCode.PageOverLimit,
      ]);

      const fewerBasic = basicFields.map((row) => (row.key === 'keywords' ? { ...row, enabled: false } : row));
      expect(checkOwnQuestions(own, fewerBasic).warnings).toEqual([]);
    });

    it('counts the project abbreviation on page 1, where researchers fill it, not on page 6 (FDPG-7)', () => {
      const basicFields = normalizeBasicFields();
      const withoutAbbreviation = basicFields.map((row) =>
        row.key === 'projectAbbreviation' ? { ...row, enabled: false } : row,
      );
      // 9 own questions and six basic fields make 15 on page 6: no warning, with or without the abbreviation.
      const own = Array.from({ length: 9 }, (_, i) => question(`q${i}`, 6));
      expect(checkOwnQuestions(own, basicFields).warnings).toEqual([]);
      expect(checkOwnQuestions(own, withoutAbbreviation).warnings).toEqual([]);
    });

    it('does not count retired questions towards the limit', () => {
      const many = Array.from({ length: FIELDS_PER_PAGE_WARNING + 1 }, (_, i) => ({
        ...question(`q${i}`, 3),
        retired: i === 0,
      }));
      expect(checkOwnQuestions(many).warnings).toEqual([]);
    });

    it('warns about a form without own questions only before its first release', () => {
      expect(checkOwnQuestions([], [], false).warnings).toEqual([{ code: OwnQuestionProblemCode.NoOwnQuestions }]);
      expect(checkOwnQuestions([], [], true).warnings).toEqual([]);
    });
  });

  describe('headings and information texts (FDPG-12)', () => {
    const info = (fieldId: string, page: number, label = {}) => ({
      ...question(fieldId, page, label),
      type: FormElementType.Info,
    });
    const heading = (fieldId: string, page: number, label?: { de?: string; en?: string }) => ({
      ...question(fieldId, page, label),
      type: FormElementType.Heading,
    });

    it('lets an information text go without a title', () => {
      expect(checkOwnQuestions([question('q', 4), info('i', 4)], []).errors).toEqual([]);
    });

    it('needs the text of a heading', () => {
      expect(checkOwnQuestions([question('q', 4), heading('h', 4, {})], []).errors).toEqual([
        { code: OwnQuestionProblemCode.LabelMissing, fieldId: 'h', page: 4 },
      ]);
    });

    it('does not count headings and information texts as fields to fill in', () => {
      const texts = Array.from({ length: 20 }, (_, i) => (i % 2 ? info(`i${i}`, 4) : heading(`h${i}`, 4)));
      expect(checkOwnQuestions([question('q', 4), ...texts], []).warnings).toEqual([]);
    });

    it('still warns that the form has no questions when it has only texts', () => {
      expect(checkOwnQuestions([heading('h', 4), info('i', 4)], []).warnings).toEqual([
        { code: OwnQuestionProblemCode.NoOwnQuestions },
      ]);
    });
  });
});
