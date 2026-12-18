import { plainToClass } from 'class-transformer';
import { useContainer, validate, ValidationError } from 'class-validator';
import { ProposalStatus } from '../../../enums/proposal-status.enum';
import { ProposalValidationPipe } from '../../../validation.pipe';
import { IsUniqueAbbreviationConstraint } from '../../../validators/is-unique-abbreviation.validator';
import { ProposalUpdateDto } from '../proposal.dto';

/**
 * FDPG-7: project abbreviation and project responsible are never required in an application to a configured data
 * source. The real class-validator rules run here with the groups the validation pipe gives, so MII is checked to
 * keep today's rules too.
 */
describe('optional basic fields on the proposal (FDPG-7)', () => {
  const checkUnique = jest.fn();

  beforeAll(() => {
    const unique = new IsUniqueAbbreviationConstraint({ checkUnique } as never);
    useContainer(
      { get: (type: new () => unknown) => (type === IsUniqueAbbreviationConstraint ? unique : new type()) },
      { fallback: true, fallbackOnErrors: true },
    );
  });

  beforeEach(() => {
    checkUnique.mockReset();
    checkUnique.mockResolvedValue(true);
  });

  const emptyResponsible = {
    projectResponsibility: { applicantIsProjectResponsible: false },
    researcher: {},
    institute: { country: 'DE' },
    participantCategory: { category: 'DATA_AND_BIOSAMPLE_RECEIVER' },
  };

  const body = (overrides: Record<string, unknown> = {}) => ({
    _id: '65a000000000000000000001',
    status: ProposalStatus.FdpgCheck,
    selectedDataSources: [],
    configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
    projectResponsible: emptyResponsible,
    ...overrides,
  });
  const mii = (overrides: Record<string, unknown> = {}) =>
    body({ selectedDataSources: ['MII'], configuredDataSources: [], ...overrides });

  /** Transforms and validates as `ProposalValidationPipe` does and returns the dto and the failed properties. */
  const run = async (plain: object) => {
    const pipe = new ProposalValidationPipe(false);
    const first = plainToClass(ProposalUpdateDto, plain, { groups: [], excludeExtraneousValues: true });
    const groups = (pipe as any).getValidationGroups(first);
    const dto = plainToClass(ProposalUpdateDto, plain, { groups, excludeExtraneousValues: true });
    const errors: ValidationError[] = await validate(dto, { always: true, groups });
    return { dto, failed: new Set(errors.map((error) => error.property)) };
  };

  describe('project abbreviation', () => {
    it.each([undefined, '', '   '])(
      'accepts a configured application without one and does not store it: %p',
      async (projectAbbreviation) => {
        const { dto, failed } = await run(body({ projectAbbreviation }));
        expect(failed.has('projectAbbreviation')).toBe(false);
        expect(dto.projectAbbreviation).toBeUndefined();
        expect(checkUnique).not.toHaveBeenCalled();
      },
    );

    it('checks a typed-in abbreviation of a configured application as today: format, length and uniqueness', async () => {
      expect((await run(body({ projectAbbreviation: 'HEART-1' }))).failed.has('projectAbbreviation')).toBe(false);
      expect(checkUnique).toHaveBeenCalledWith({ projectAbbreviation: 'HEART-1' }, '65a000000000000000000001');

      expect((await run(body({ projectAbbreviation: 'X'.repeat(26) }))).failed.has('projectAbbreviation')).toBe(true);

      checkUnique.mockResolvedValue(false);
      expect((await run(body({ projectAbbreviation: 'TAKEN' }))).failed.has('projectAbbreviation')).toBe(true);
    });

    it.each([undefined, '', '   '])('still refuses an MII application without one: %p', async (projectAbbreviation) => {
      const { failed } = await run(mii({ projectAbbreviation }));
      expect(failed.has('projectAbbreviation')).toBe(true);
    });

    it('keeps an MII abbreviation as sent', async () => {
      const { dto, failed } = await run(mii({ projectAbbreviation: 'MII-1' }));
      expect(failed.has('projectAbbreviation')).toBe(false);
      expect(dto.projectAbbreviation).toBe('MII-1');
    });
  });

  describe('project responsible', () => {
    it('accepts a configured application that leaves the block empty, or has none', async () => {
      expect((await run(body({ projectAbbreviation: 'A1' }))).failed.has('projectResponsible')).toBe(false);
      expect(
        (await run(body({ projectAbbreviation: 'A1', projectResponsible: undefined }))).failed.has('projectResponsible'),
      ).toBe(false);
    });

    it('checks the block of a configured application as today once the researcher typed someone in', async () => {
      const half = { ...emptyResponsible, researcher: { firstName: 'Jane' } };
      expect((await run(body({ projectAbbreviation: 'A1', projectResponsible: half }))).failed.has('projectResponsible')).toBe(
        true,
      );
    });

    it('accepts "the applicant is responsible" in a configured application', async () => {
      const applicant = { ...emptyResponsible, projectResponsibility: { applicantIsProjectResponsible: true } };
      const { failed } = await run(body({ projectAbbreviation: 'A1', projectResponsible: applicant }));
      expect(failed.has('projectResponsible')).toBe(false);
    });

    it('still refuses an MII application with an empty block', async () => {
      const { failed } = await run(mii({ projectAbbreviation: 'MII-1' }));
      expect(failed.has('projectResponsible')).toBe(true);
    });
  });
});
