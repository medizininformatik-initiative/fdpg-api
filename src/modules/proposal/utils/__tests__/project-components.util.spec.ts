import { Types } from 'mongoose';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { SetProjectComponentsDto } from '../../dto/set-project-components.dto';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { DIFEProposalTypeOfUse, ProposalTypeOfUse } from '../../enums/proposal-type-of-use.enum';
import {
  buildInitialProjectComponentNames,
  formatProjectComponentsForCsv,
  getProjectComponentsForOutput,
  getTickedProjectComponentIds,
  normaliseDizProjectComponentSelection,
  validateProjectComponentsUpdate,
} from '../project-components.util';

const MII_NAMES = {
  [ProposalTypeOfUse.Distributed]: 'Analyzes are distributed',
  [ProposalTypeOfUse.Centralized]: 'Data is brought together and analyzed centrally',
  [ProposalTypeOfUse.Biosample]: 'Biological samples are analysed',
};
const DIFE_NAMES = {
  [DIFEProposalTypeOfUse.DATA_SHIELD]: 'DataSHIELD',
  [DIFEProposalTypeOfUse.EXTERNAL_SR]: 'External Server',
  [DIFEProposalTypeOfUse.INTERNAL_SR]: 'Internal SAS/R server',
};

const ID_A = '6741f0c2a1b2c3d4e5f60711';
const ID_B = '6741f0c2a1b2c3d4e5f60712';
const ID_C = '6741f0c2a1b2c3d4e5f60713';
const ID_UNKNOWN = '6741f0c2a1b2c3d4e5f60799';

const withTypeOfUse = (selectedDataSources: PlatformIdentifier[] | undefined, usage?: unknown, difeUsage?: unknown) =>
  ({ selectedDataSources, userProject: { typeOfUse: { usage, difeUsage } } }) as any;

// Stored entries with ObjectId ids, as Mongoose returns them.
const storedComponents = (...entries: Array<[string, string, boolean?]>) =>
  entries.map(([id, name, crossedOut]) => ({ _id: new Types.ObjectId(id), name, crossedOut: !!crossedOut }));

const getValidationError = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationException);
    return (error as ValidationException).validationErrors[0];
  }
  throw new Error('Expected a ValidationException');
};

describe('project-components.util', () => {
  describe('buildInitialProjectComponentNames', () => {
    it.each(Object.entries(MII_NAMES))('maps the MII type of use %s', (usage, name) => {
      expect(buildInitialProjectComponentNames(withTypeOfUse([PlatformIdentifier.Mii], [usage]))).toEqual([name]);
    });

    it.each(Object.entries(DIFE_NAMES))('maps the DIfE type of use %s', (difeUsage, name) => {
      expect(
        buildInitialProjectComponentNames(withTypeOfUse([PlatformIdentifier.LegacyDife], [], [difeUsage])),
      ).toEqual([name]);
    });

    it('lists all six types of use in map order, MII first', () => {
      const proposal = withTypeOfUse(
        [PlatformIdentifier.LegacyDife, PlatformIdentifier.Mii],
        [ProposalTypeOfUse.Biosample, ProposalTypeOfUse.Distributed, ProposalTypeOfUse.Centralized],
        [DIFEProposalTypeOfUse.INTERNAL_SR, DIFEProposalTypeOfUse.DATA_SHIELD, DIFEProposalTypeOfUse.EXTERNAL_SR],
      );

      expect(buildInitialProjectComponentNames(proposal)).toEqual([
        'Analyzes are distributed',
        'Data is brought together and analyzed centrally',
        'Biological samples are analysed',
        'DataSHIELD',
        'External Server',
        'Internal SAS/R server',
      ]);
    });

    it('ignores usage when MII is not selected', () => {
      const proposal = withTypeOfUse(
        [PlatformIdentifier.LegacyDife],
        [ProposalTypeOfUse.Distributed],
        [DIFEProposalTypeOfUse.DATA_SHIELD],
      );

      expect(buildInitialProjectComponentNames(proposal)).toEqual(['DataSHIELD']);
    });

    it('ignores difeUsage when DIfE is not selected', () => {
      const proposal = withTypeOfUse(
        [PlatformIdentifier.Mii],
        [ProposalTypeOfUse.Distributed],
        [DIFEProposalTypeOfUse.DATA_SHIELD],
      );

      expect(buildInitialProjectComponentNames(proposal)).toEqual(['Analyzes are distributed']);
    });

    it.each([[undefined], [[]]])('takes usage when selectedDataSources is %p', (selectedDataSources) => {
      const proposal = withTypeOfUse(
        selectedDataSources as PlatformIdentifier[],
        [ProposalTypeOfUse.Centralized],
        [DIFEProposalTypeOfUse.DATA_SHIELD],
      );

      expect(buildInitialProjectComponentNames(proposal)).toEqual(['Data is brought together and analyzed centrally']);
    });

    it('skips NONE and unknown values', () => {
      const proposal = withTypeOfUse(
        [PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife],
        ['NONE', ProposalTypeOfUse.Biosample, 'SOMETHING'],
        ['NONE'],
      );

      expect(buildInitialProjectComponentNames(proposal)).toEqual(['Biological samples are analysed']);
    });

    it.each([
      ['no userProject', { selectedDataSources: [PlatformIdentifier.Mii] }],
      ['no typeOfUse', { selectedDataSources: [PlatformIdentifier.Mii], userProject: {} }],
      ['usage that is not an array', withTypeOfUse([PlatformIdentifier.Mii], 'DISTRIBUTED')],
      ['no proposal', undefined],
    ])('returns [] for %s', (_label, proposal) => {
      expect(buildInitialProjectComponentNames(proposal as any)).toEqual([]);
    });
  });

  describe('getProjectComponentsForOutput', () => {
    it('returns the stored list with string ids and boolean crossedOut', () => {
      const proposal = {
        status: ProposalStatus.Contracting,
        projectComponents: [
          { _id: new Types.ObjectId(ID_A), name: 'A', crossedOut: true },
          { _id: new Types.ObjectId(ID_B), name: 'B' },
        ],
        ...withTypeOfUse([PlatformIdentifier.Mii], [ProposalTypeOfUse.Distributed]),
      };

      expect(getProjectComponentsForOutput(proposal)).toEqual([
        { _id: ID_A, name: 'A', crossedOut: true },
        { _id: ID_B, name: 'B', crossedOut: false },
      ]);
    });

    it.each([ProposalStatus.Draft, ProposalStatus.FdpgCheck, ProposalStatus.Rework])(
      'derives the list without ids in %s',
      (status) => {
        const proposal = {
          status,
          ...withTypeOfUse([PlatformIdentifier.Mii], [ProposalTypeOfUse.Distributed, ProposalTypeOfUse.Biosample]),
        };

        expect(getProjectComponentsForOutput(proposal)).toEqual([
          { name: 'Analyzes are distributed', crossedOut: false },
          { name: 'Biological samples are analysed', crossedOut: false },
        ]);
      },
    );

    it.each([
      ['LOCATION_CHECK with an empty stored list', ProposalStatus.LocationCheck, []],
      ['LOCATION_CHECK without a list', ProposalStatus.LocationCheck, undefined],
      ['EXPECT_DATA_DELIVERY without a list', ProposalStatus.ExpectDataDelivery, undefined],
      ['ARCHIVED without a list', ProposalStatus.Archived, undefined],
    ])('returns [] for %s', (_label, status, projectComponents) => {
      const proposal = {
        status,
        projectComponents,
        ...withTypeOfUse([PlatformIdentifier.Mii], [ProposalTypeOfUse.Distributed]),
      };

      expect(getProjectComponentsForOutput(proposal)).toEqual([]);
    });
  });

  describe('getTickedProjectComponentIds', () => {
    it('collects the ids of both answer types, reviewed or declined, and skips answers without ids', () => {
      const proposal = {
        conditionalApprovals: [
          { location: 'UKL', isAccepted: true, reviewedAt: new Date(), projectComponentIds: [ID_A] },
          { location: 'UKT', isAccepted: false, reviewedAt: new Date(), projectComponentIds: [ID_B] },
          { location: 'UKRUB' },
        ],
        uacApprovals: [{ location: 'UKHD', projectComponentIds: [ID_A, ID_C] }, { location: 'UKA' }],
      };

      expect(getTickedProjectComponentIds(proposal)).toEqual(new Set([ID_A, ID_B, ID_C]));
    });

    it('returns an empty set without answers', () => {
      expect(getTickedProjectComponentIds({})).toEqual(new Set());
    });
  });

  describe('validateProjectComponentsUpdate', () => {
    // A ticked by UKL, B not ticked, C crossed out and not ticked (any more).
    const getProposal = () => ({
      status: ProposalStatus.LocationCheck,
      projectComponents: storedComponents([ID_A, 'Alpha'], [ID_B, 'Beta'], [ID_C, 'Gamma', true]),
      conditionalApprovals: [],
      uacApprovals: [{ location: 'UKL', projectComponentIds: [ID_A] }],
    });
    const dto = (...projectComponents: SetProjectComponentsDto['projectComponents']) =>
      ({ projectComponents }) as SetProjectComponentsDto;

    const expectInvalid = (fn: () => unknown, constraint: string, message: string) => {
      const error = getValidationError(fn);
      expect(error).toEqual(
        expect.objectContaining({
          code: BadRequestError.ProjectComponentsInvalid,
          property: 'projectComponents',
          constraint,
          message,
        }),
      );
    };

    it('accepts the unchanged list', () => {
      expect(() =>
        validateProjectComponentsUpdate(
          getProposal(),
          dto(
            { _id: ID_A, name: 'Alpha' },
            { _id: ID_B, name: 'Beta' },
            { _id: ID_C, name: 'Gamma', crossedOut: true },
          ),
        ),
      ).not.toThrow();
    });

    it('refuses an unknown id', () => {
      expectInvalid(
        () =>
          validateProjectComponentsUpdate(
            getProposal(),
            dto({ _id: ID_A, name: 'Alpha' }, { _id: ID_UNKNOWN, name: 'X' }),
          ),
        'projectComponentUnknown',
        `Project component ${ID_UNKNOWN} does not exist`,
      );
    });

    it('refuses an id sent twice', () => {
      expectInvalid(
        () =>
          validateProjectComponentsUpdate(
            getProposal(),
            dto({ _id: ID_A, name: 'Alpha' }, { _id: ID_A, name: 'Other' }),
          ),
        'projectComponentDuplicateId',
        `Project component ${ID_A} is listed more than once`,
      );
    });

    it.each(['alpha', '  ALPHA  ', 'Alpha'])('refuses the duplicate name %p', (name) => {
      expectInvalid(
        () => validateProjectComponentsUpdate(getProposal(), dto({ _id: ID_A, name: 'Alpha' }, { name })),
        'projectComponentDuplicateName',
        `The name "${name.trim()}" is used more than once`,
      );
    });

    it('refuses to remove an entry that a location ticked', () => {
      expectInvalid(
        () => validateProjectComponentsUpdate(getProposal(), dto({ _id: ID_B, name: 'Beta' })),
        'projectComponentTicked',
        `Project component ${ID_A} was ticked by a location and cannot be removed. Cross it out instead`,
      );
    });

    it('counts ticks of a conditional approval that FDPG declined', () => {
      const proposal = {
        ...getProposal(),
        uacApprovals: [],
        conditionalApprovals: [
          { location: 'UKT', isAccepted: false, reviewedAt: new Date(), projectComponentIds: [ID_B] },
        ],
      };

      expectInvalid(
        () => validateProjectComponentsUpdate(proposal, dto({ _id: ID_A, name: 'Alpha' })),
        'projectComponentTicked',
        `Project component ${ID_B} was ticked by a location and cannot be removed. Cross it out instead`,
      );
    });

    it('refuses to cross out an entry no location ticked', () => {
      expectInvalid(
        () =>
          validateProjectComponentsUpdate(
            getProposal(),
            dto({ _id: ID_A, name: 'Alpha' }, { _id: ID_B, name: 'Beta', crossedOut: true }),
          ),
        'projectComponentNotTicked',
        `Project component ${ID_B} was not ticked by any location. Remove it instead of crossing it out`,
      );
    });

    it('refuses a new entry that is crossed out', () => {
      expectInvalid(
        () =>
          validateProjectComponentsUpdate(
            getProposal(),
            dto({ _id: ID_A, name: 'Alpha' }, { name: ' New ', crossedOut: true }),
          ),
        'projectComponentNotTicked',
        'Project component "New" was not ticked by any location. Remove it instead of crossing it out',
      );
    });

    it('refuses a list in which every entry is crossed out', () => {
      expectInvalid(
        () =>
          validateProjectComponentsUpdate(
            getProposal(),
            dto({ _id: ID_A, name: 'Alpha', crossedOut: true }, { _id: ID_C, name: 'Gamma', crossedOut: true }),
          ),
        'projectComponentActiveRequired',
        'At least one project component must remain that is not crossed out',
      );
    });

    it('allows renaming, crossing out and restoring a ticked entry', () => {
      const proposal = getProposal();

      expect(() =>
        validateProjectComponentsUpdate(
          proposal,
          dto({ _id: ID_A, name: 'Alpha renamed', crossedOut: true }, { _id: ID_B, name: 'Beta' }),
        ),
      ).not.toThrow();

      proposal.projectComponents[0].crossedOut = true;
      expect(() =>
        validateProjectComponentsUpdate(
          proposal,
          dto({ _id: ID_A, name: 'Alpha', crossedOut: false }, { _id: ID_B, name: 'Beta' }),
        ),
      ).not.toThrow();
    });

    it('lets an already crossed-out entry without ticks stay crossed out, be restored or be removed', () => {
      const keep = dto({ _id: ID_A, name: 'Alpha' }, { _id: ID_C, name: 'Gamma', crossedOut: true });
      const restore = dto({ _id: ID_A, name: 'Alpha' }, { _id: ID_C, name: 'Gamma', crossedOut: false });
      const remove = dto({ _id: ID_A, name: 'Alpha' });

      expect(() => validateProjectComponentsUpdate(getProposal(), keep)).not.toThrow();
      expect(() => validateProjectComponentsUpdate(getProposal(), restore)).not.toThrow();
      expect(() => validateProjectComponentsUpdate(getProposal(), remove)).not.toThrow();
    });

    it('allows removing an unticked entry and adding new ones on a project without a list', () => {
      const proposal = { status: ProposalStatus.Contracting };

      expect(() => validateProjectComponentsUpdate(proposal, dto({ name: 'First' }, { name: 'Second' }))).not.toThrow();
    });
  });

  describe('normaliseDizProjectComponentSelection', () => {
    // A and B active, C crossed out. UKL ticked C in its stored conditional approval, UKHD in its UAC approval.
    const getProposal = () => ({
      status: ProposalStatus.Contracting,
      projectComponents: storedComponents([ID_A, 'Alpha'], [ID_B, 'Beta'], [ID_C, 'Gamma', true]),
      conditionalApprovals: [{ location: 'UKL', projectComponentIds: [ID_A, ID_C] }],
      uacApprovals: [
        { location: 'UKHD', projectComponentIds: [ID_C] },
        { location: 'UKT', projectComponentIds: [ID_B] },
      ],
    });

    const expectInvalid = (fn: () => unknown, constraint: string, message: string) => {
      const error = getValidationError(fn);
      expect(error).toEqual(
        expect.objectContaining({
          code: BadRequestError.ProjectComponentSelectionInvalid,
          property: 'projectComponentIds',
          constraint,
          message,
        }),
      );
    };

    it.each([[undefined], [[ID_UNKNOWN]], [[ID_A]]])('ignores the ids %p of a decline', (projectComponentIds) => {
      expect(
        normaliseDizProjectComponentSelection(getProposal(), 'UKT', { value: false, projectComponentIds }),
      ).toBeUndefined();
    });

    it.each([[undefined], [[]]])('accepts %p for an approval when the project has no list', (projectComponentIds) => {
      const proposal = { status: ProposalStatus.LocationCheck };

      expect(normaliseDizProjectComponentSelection(proposal, 'UKT', { value: true, projectComponentIds })).toEqual([]);
    });

    it('refuses ids for an approval when the project has no list', () => {
      expectInvalid(
        () =>
          normaliseDizProjectComponentSelection({ projectComponents: [] }, 'UKT', {
            value: true,
            projectComponentIds: [ID_A],
          }),
        'projectComponentUnknown',
        `Project component ${ID_A} does not exist`,
      );
    });

    it.each([[undefined], [[]], [[ID_C]]])(
      'refuses an approval without a tick on an entry that is not crossed out: %p',
      (projectComponentIds) => {
        expectInvalid(
          () => normaliseDizProjectComponentSelection(getProposal(), 'UKL', { value: true, projectComponentIds }),
          'projectComponentActiveRequired',
          'Select at least one project component that is not crossed out',
        );
      },
    );

    it('refuses an unknown id', () => {
      expectInvalid(
        () =>
          normaliseDizProjectComponentSelection(getProposal(), 'UKT', {
            value: true,
            projectComponentIds: [ID_A, ID_UNKNOWN],
          }),
        'projectComponentUnknown',
        `Project component ${ID_UNKNOWN} does not exist`,
      );
    });

    it('refuses a newly ticked crossed-out entry, also when another location ticked it', () => {
      expectInvalid(
        () =>
          normaliseDizProjectComponentSelection(getProposal(), 'UKT', {
            value: true,
            projectComponentIds: [ID_B, ID_C],
          }),
        'projectComponentCrossedOut',
        `Project component ${ID_C} is crossed out and cannot be selected`,
      );
    });

    it('keeps a crossed-out entry stored in the conditional approval of the location', () => {
      expect(
        normaliseDizProjectComponentSelection(getProposal(), 'UKL', { value: true, projectComponentIds: [ID_C, ID_A] }),
      ).toEqual([ID_A, ID_C]);
    });

    it('keeps a crossed-out entry stored in the UAC approval of the location', () => {
      expect(
        normaliseDizProjectComponentSelection(getProposal(), 'UKHD', {
          value: true,
          projectComponentIds: [ID_C, ID_B],
        }),
      ).toEqual([ID_B, ID_C]);
    });

    it('removes duplicates and follows the order of the list', () => {
      expect(
        normaliseDizProjectComponentSelection(getProposal(), 'UKT', {
          value: true,
          projectComponentIds: [ID_B, ID_A, ID_B],
        }),
      ).toEqual([ID_A, ID_B]);
    });
  });

  describe('formatProjectComponentsForCsv', () => {
    const getProposal = () => ({
      projectComponents: storedComponents([ID_A, 'Alpha'], [ID_B, 'Beta', true], [ID_C, 'Gamma; with semicolon']),
      conditionalApprovals: [
        { location: 'UKL', projectComponentIds: [ID_C, ID_A] },
        { location: 'UKT', projectComponentIds: [] },
        { location: 'UKRUB' },
      ],
      uacApprovals: [
        { location: 'UKL', projectComponentIds: [ID_B] },
        { location: 'UKHD', projectComponentIds: [ID_C, ID_UNKNOWN, ID_B] },
      ],
    });

    it('writes the names in list order, separated by "; ", from the conditional approval first', () => {
      expect(formatProjectComponentsForCsv(getProposal(), 'UKL')).toBe('Alpha; Gamma; with semicolon');
    });

    it('marks crossed-out entries and skips unknown ids', () => {
      expect(formatProjectComponentsForCsv(getProposal(), 'UKHD')).toBe('Beta (removed); Gamma; with semicolon');
    });

    it.each([
      ['an answer with an empty id list', 'UKT'],
      ['an answer from before the release', 'UKRUB'],
      ['no answer', 'UKA'],
    ])('returns an empty cell for %s', (_label, location) => {
      expect(formatProjectComponentsForCsv(getProposal(), location)).toBe('');
    });

    it('returns an empty cell when the project has no list', () => {
      expect(
        formatProjectComponentsForCsv({ uacApprovals: [{ location: 'UKL', projectComponentIds: [ID_A] }] }, 'UKL'),
      ).toBe('');
    });
  });
});
