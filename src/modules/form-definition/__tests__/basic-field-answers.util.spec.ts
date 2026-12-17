import { WizardPage } from '../enum/form-definition.enum';
import { BASIC_FIELD_REQUIRED, checkRequiredBasicFields } from '../utils/basic-field-answers.util';
import { normalizeBasicFields } from '../utils/basic-field-rules.util';

const settings = (overrides: Record<string, { enabled?: boolean; required?: boolean }>) =>
  normalizeBasicFields().map((row) => ({ ...row, ...overrides[row.key] }));

const application = (generalProjectInformation: Record<string, unknown> = {}) => ({
  userProject: { generalProjectInformation: { projectTitle: 'Title', ...generalProjectInformation } },
  applicant: { researcher: { firstName: 'Nora' }, institute: { name: 'Uni' } },
  projectUser: { projectUserType: 'APPLICANT_AS_PRIVATE_PERSON' },
  participants: [],
});

const keys = (problems: { params?: Record<string, string | number> }[]) => problems.map((p) => p.params?.key);

describe('checkRequiredBasicFields (FDPG-7)', () => {
  it('refuses an empty basic field the data source made required, on its page', () => {
    const problems = checkRequiredBasicFields(settings({ keywords: { enabled: true, required: true } }), application());
    expect(problems).toEqual([
      { code: BASIC_FIELD_REQUIRED, page: WizardPage.ProjectDetails, params: { key: 'keywords' } },
    ]);
  });

  it('accepts it once filled, and counts blank entries as empty', () => {
    const required = settings({ keywords: { enabled: true, required: true } });
    expect(checkRequiredBasicFields(required, application({ keywords: ['  '] }))).toHaveLength(1);
    expect(checkRequiredBasicFields(required, application({ keywords: ['cohort'] }))).toEqual([]);
  });

  it('does not require a field that is optional or switched off', () => {
    expect(checkRequiredBasicFields(settings({ keywords: { enabled: true, required: false } }), application())).toEqual(
      [],
    );
    expect(checkRequiredBasicFields(settings({ keywords: { enabled: false, required: true } }), application())).toEqual(
      [],
    );
  });

  it('checks the funding question and its reference number', () => {
    const required = settings({
      projectFunding: { enabled: true, required: true },
      fundingReferenceNumber: { enabled: true, required: true },
    });
    expect(keys(checkRequiredBasicFields(required, application()))).toEqual([
      'projectFunding',
      'fundingReferenceNumber',
    ]);
    expect(
      checkRequiredBasicFields(required, application({ projectFunding: 'DFG', fundingReferenceNumber: 'AB-1' })),
    ).toEqual([]);
  });

  it('finds the always-required fields in their storage', () => {
    const empty = { userProject: { generalProjectInformation: {} }, applicant: { researcher: {}, institute: {} } };
    expect(keys(checkRequiredBasicFields(normalizeBasicFields(), empty))).toEqual([
      'projectTitle',
      'personalDetails',
      'institution',
      'projectUser',
    ]);
    expect(checkRequiredBasicFields(normalizeBasicFields(), application())).toEqual([]);
  });
});
