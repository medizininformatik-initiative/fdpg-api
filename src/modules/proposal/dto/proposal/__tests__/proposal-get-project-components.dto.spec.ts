import { ClassTransformOptions, plainToClass } from 'class-transformer';
import mongoose, { Model, Types } from 'mongoose';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { Location } from 'src/modules/location/schema/location.schema';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { convertUserToGroups } from 'src/shared/utils/user-group.utils';
import { ProposalValidation } from '../../../enums/porposal-validation.enum';
import { ProposalStatus } from '../../../enums/proposal-status.enum';
import { ProposalTypeOfUse } from '../../../enums/proposal-type-of-use.enum';
import { getProposalSchemaFactory } from '../../../schema/proposal.schema';
import { ProposalGetDto } from '../proposal.dto';

const ID_A = '6741f0c2a1b2c3d4e5f60711';
const ID_B = '6741f0c2a1b2c3d4e5f60712';

// Documents are only built and converted, never saved, so the location model is not used.
const ProposalModel = mongoose.model(
  'ProposalGetProjectComponentsDtoSpec',
  getProposalSchemaFactory({} as Model<Location>),
);

const buildUser = (role: Role, miiLocation?: string): IRequestUser =>
  ({
    userId: `${role}-id`,
    singleKnownRole: role,
    roles: [role],
    miiLocation,
    assignedDataSources: role === Role.DataSourceMember ? [PlatformIdentifier.Mii] : [],
  }) as IRequestUser;

// Same options as ProposalCrudService.find.
const toOutput = (plain: Record<string, unknown>, user: IRequestUser): ProposalGetDto =>
  plainToClass(ProposalGetDto, plain, {
    strategy: 'excludeAll',
    groups: [...convertUserToGroups(user), ProposalValidation.IsOutput, user.singleKnownRole],
    selectedDataSources: [PlatformIdentifier.Mii],
  } as ClassTransformOptions);

const buildProposal = (overrides: Record<string, unknown> = {}) =>
  new ProposalModel({
    projectAbbreviation: 'COMP',
    status: ProposalStatus.Contracting,
    selectedDataSources: [PlatformIdentifier.Mii],
    ownerId: 'owner-id',
    userProject: { typeOfUse: { usage: [ProposalTypeOfUse.Distributed] } },
    projectComponents: [
      { _id: new Types.ObjectId(ID_A), name: 'Analyzes are distributed', crossedOut: true },
      { _id: new Types.ObjectId(ID_B), name: 'Sub-analysis', crossedOut: false },
    ],
    uacApprovedLocations: ['UKT', 'UKL'],
    conditionalApprovals: [{ location: 'UKT', dataAmount: 1, conditionReasoning: 'C', projectComponentIds: [ID_A] }],
    uacApprovals: [{ location: 'UKL', dataAmount: 2, projectComponentIds: [ID_B] }],
    ...overrides,
  }).toObject();

const expectedComponents = [
  { _id: ID_A, name: 'Analyzes are distributed', crossedOut: true },
  { _id: ID_B, name: 'Sub-analysis', crossedOut: false },
];

describe('ProposalGetDto project components', () => {
  it.each([
    ['FdpgMember', buildUser(Role.FdpgMember)],
    ['DataSourceMember', buildUser(Role.DataSourceMember)],
    ['DizMember', buildUser(Role.DizMember, 'UKT')],
    ['UacMember', buildUser(Role.UacMember, 'UKT')],
    ['Researcher', buildUser(Role.Researcher)],
    ['DataManagementOffice', buildUser(Role.DataManagementOffice, 'UKHD')],
  ])('sends the list to %s', (_label, user) => {
    expect(toOutput(buildProposal(), user).projectComponents).toEqual(expectedComponents);
  });

  it('sends the derived list without ids before LOCATION_CHECK', () => {
    const output = toOutput(
      buildProposal({ status: ProposalStatus.FdpgCheck, projectComponents: undefined }),
      buildUser(Role.Researcher),
    );

    expect(output.projectComponents).toEqual([{ name: 'Analyzes are distributed', crossedOut: false }]);
  });

  it('stores no list on a document that has none', () => {
    expect(buildProposal({ projectComponents: undefined })).not.toHaveProperty('projectComponents');
  });

  it('sends FDPG the ids of every location', () => {
    const output = toOutput(buildProposal(), buildUser(Role.FdpgMember));

    expect(
      output.conditionalApprovals.map(({ location, projectComponentIds }) => ({ location, projectComponentIds })),
    ).toEqual([{ location: 'UKT', projectComponentIds: [ID_A] }]);
    expect(output.uacApprovals.map(({ location, projectComponentIds }) => ({ location, projectComponentIds }))).toEqual(
      [{ location: 'UKL', projectComponentIds: [ID_B] }],
    );
  });

  it.each([Role.DizMember, Role.UacMember])('sends a %s the ids of its own location only', (role) => {
    const atUkt = toOutput(buildProposal(), buildUser(role, 'UKT'));
    const atUkl = toOutput(buildProposal(), buildUser(role, 'UKL'));

    expect(atUkt.conditionalApprovals.map((answer) => answer.projectComponentIds)).toEqual([[ID_A]]);
    expect(atUkt.uacApprovals).toEqual([]);
    expect(atUkl.conditionalApprovals).toEqual([]);
    expect(atUkl.uacApprovals.map((answer) => answer.projectComponentIds)).toEqual([[ID_B]]);
  });

  it('sends the researcher no answers, as before', () => {
    const output = toOutput(buildProposal(), buildUser(Role.Researcher));

    expect(output.conditionalApprovals).toBeUndefined();
    expect(output.uacApprovals).toBeUndefined();
  });
});
