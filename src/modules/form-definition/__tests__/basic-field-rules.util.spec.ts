import { BASIC_FIELD_CATALOGUE } from '../constants/basic-field-catalogue.constants';
import { BasicFieldProblemCode, checkBasicFields, normalizeBasicFields } from '../utils/basic-field-rules.util';

type Row = { key: string; enabled: boolean; required: boolean };
const byKey = (rows: Row[]) => new Map(rows.map((row) => [row.key, row]));
const codes = (rows: Row[]) => checkBasicFields(rows).map((p) => `${p.code}:${p.params.key}`);

describe('basic-field rules (FDPG-7, W-4 decision 3)', () => {
  describe('normalizeBasicFields', () => {
    it('returns one row per catalogue field, in catalogue order', () => {
      expect(normalizeBasicFields().map((row) => row.key)).toEqual(BASIC_FIELD_CATALOGUE.map((f) => f.key));
    });

    it('starts every field on, required only where it is always required', () => {
      const rows = byKey(normalizeBasicFields());
      expect(rows.get('projectTitle')).toEqual({ key: 'projectTitle', enabled: true, required: true });
      expect(rows.get('typeOfUse').required).toBe(true);
      expect(rows.get('keywords')).toEqual({ key: 'keywords', enabled: true, required: false });
      expect(rows.get('participants')).toEqual({ key: 'participants', enabled: true, required: false });
    });

    it('keeps always-on fields on', () => {
      const rows = byKey(normalizeBasicFields([{ key: 'projectDetails', enabled: false, required: false }]));
      expect(rows.get('projectDetails')).toEqual({ key: 'projectDetails', enabled: true, required: true });
    });

    it('never requires a field that is never required', () => {
      const rows = byKey(
        normalizeBasicFields([
          { key: 'participants', enabled: true, required: true },
          { key: 'desiredStartTime', enabled: true, required: true },
        ]),
      );
      expect(rows.get('participants').required).toBe(false);
      expect(rows.get('desiredStartTime').required).toBe(false);
    });

    it("keeps the data source's choice where it chooses", () => {
      const rows = byKey(
        normalizeBasicFields([
          { key: 'keywords', enabled: true, required: true },
          { key: 'projectFunding', enabled: false, required: false },
        ]),
      );
      expect(rows.get('keywords')).toEqual({ key: 'keywords', enabled: true, required: true });
      expect(rows.get('projectFunding')).toEqual({ key: 'projectFunding', enabled: false, required: false });
    });

    it('does not require a field that is off', () => {
      const rows = byKey(normalizeBasicFields([{ key: 'keywords', enabled: false, required: true }]));
      expect(rows.get('keywords').required).toBe(false);
    });

    it('switches the funding reference off with the funding question', () => {
      const rows = byKey(
        normalizeBasicFields([
          { key: 'projectFunding', enabled: false, required: false },
          { key: 'fundingReferenceNumber', enabled: true, required: true },
        ]),
      );
      expect(rows.get('fundingReferenceNumber')).toEqual({
        key: 'fundingReferenceNumber',
        enabled: false,
        required: false,
      });
    });

    it('keeps the funding reference while the funding question is on', () => {
      const rows = byKey(
        normalizeBasicFields([
          { key: 'projectFunding', enabled: true, required: true },
          { key: 'fundingReferenceNumber', enabled: true, required: true },
        ]),
      );
      expect(rows.get('fundingReferenceNumber')).toEqual({
        key: 'fundingReferenceNumber',
        enabled: true,
        required: true,
      });
    });
  });

  describe('checkBasicFields', () => {
    it('finds nothing in normalized rows', () => {
      expect(checkBasicFields(normalizeBasicFields())).toEqual([]);
    });

    it('reports each missing catalogue field with its page', () => {
      const rows = normalizeBasicFields().filter((row) => row.key !== 'keywords');
      expect(checkBasicFields(rows)).toEqual([
        { code: BasicFieldProblemCode.Missing, page: 6, params: { key: 'keywords' } },
      ]);
    });

    it('does not report the fields added later when a draft stored before them has no row (FDPG-7)', () => {
      const added = ['projectAbbreviation', 'projectDuration', 'projectResponsible'];
      const rows = normalizeBasicFields().filter((row) => !added.includes(row.key));
      expect(checkBasicFields(rows)).toEqual([]);
    });

    it('reports a field added later that is required, switched on or off (FDPG-7)', () => {
      const rows = byKey(normalizeBasicFields());
      rows.set('projectAbbreviation', { key: 'projectAbbreviation', enabled: true, required: true });
      rows.set('projectResponsible', { key: 'projectResponsible', enabled: false, required: true });
      expect(checkBasicFields([...rows.values()])).toEqual([
        { code: BasicFieldProblemCode.RequiredNever, page: 6, params: { key: 'projectAbbreviation' } },
        { code: BasicFieldProblemCode.RequiredWhileOff, page: 7, params: { key: 'projectResponsible' } },
      ]);
    });

    it('reports a broken rule for every kind', () => {
      const rows = byKey(normalizeBasicFields());
      rows.set('projectTitle', { key: 'projectTitle', enabled: false, required: false });
      rows.set('typeOfUse', { key: 'typeOfUse', enabled: true, required: false });
      rows.set('participants', { key: 'participants', enabled: true, required: true });
      rows.set('projectFunding', { key: 'projectFunding', enabled: false, required: false });
      rows.set('fundingReferenceNumber', { key: 'fundingReferenceNumber', enabled: true, required: false });
      rows.set('keywords', { key: 'keywords', enabled: false, required: true });

      expect(codes([...rows.values()]).sort()).toEqual(
        [
          `${BasicFieldProblemCode.AlwaysOn}:projectTitle`,
          `${BasicFieldProblemCode.RequiredAlways}:typeOfUse`,
          `${BasicFieldProblemCode.RequiredNever}:participants`,
          `${BasicFieldProblemCode.ParentOff}:fundingReferenceNumber`,
          `${BasicFieldProblemCode.RequiredWhileOff}:keywords`,
        ].sort(),
      );
    });
  });
});
