import { ClassTransformOptions, plainToClass } from 'class-transformer';
import mongoose, { Model } from 'mongoose';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { Location } from 'src/modules/location/schema/location.schema';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { convertUserToGroups } from 'src/shared/utils/user-group.utils';
import { ProposalValidation } from '../../../enums/porposal-validation.enum';
import { ProposalStatus } from '../../../enums/proposal-status.enum';
import { getProposalSchemaFactory } from '../../../schema/proposal.schema';
import { ProposalGetDto } from '../proposal.dto';

// Documents are only built and converted, never saved, so the location model is not used.
const ProposalModel = mongoose.model(
  'ProposalGetSignedContractsDtoSpec',
  getProposalSchemaFactory({} as Model<Location>),
);

const SIGNED = ['UKT', 'UKHD', 'UKA'];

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
    projectAbbreviation: 'SIGNED',
    status: ProposalStatus.ExpectDataDelivery,
    selectedDataSources: [PlatformIdentifier.Mii],
    ownerId: 'owner-id',
    uacApprovedLocations: ['UKT', 'UKHD', 'UKA', 'UKF'],
    requestedButExcludedLocations: ['UKF'],
    signedContracts: SIGNED,
    dataDelivery: { dataManagementSite: 'UKHD', deliveryInfos: [] },
    ...overrides,
  }).toObject();

describe('ProposalGetDto signedContracts', () => {
  it.each([
    ['FdpgMember', buildUser(Role.FdpgMember)],
    ['DataSourceMember', buildUser(Role.DataSourceMember)],
    ['DataManagementOffice', buildUser(Role.DataManagementOffice, 'UKHD')],
  ])('sends %s every location that signed the contract', (_label, user) => {
    expect(toOutput(buildProposal(), user).signedContracts).toEqual(SIGNED);
  });

  it('sends the data management site locations that are not its own', () => {
    const output = toOutput(
      buildProposal({ signedContracts: ['UKT', 'UKA'] }),
      buildUser(Role.DataManagementOffice, 'UKHD'),
    );

    expect(output.signedContracts).toEqual(['UKT', 'UKA']);
  });

  it('sends the data management site an empty list when no location signed', () => {
    const output = toOutput(buildProposal({ signedContracts: [] }), buildUser(Role.DataManagementOffice, 'UKHD'));

    expect(output.signedContracts).toEqual([]);
  });

  it.each([Role.DizMember, Role.UacMember])('sends a %s its own location only', (role) => {
    expect(toOutput(buildProposal(), buildUser(role, 'UKT')).signedContracts).toEqual(['UKT']);
    expect(toOutput(buildProposal(), buildUser(role, 'UKHD')).signedContracts).toEqual(['UKHD']);
  });

  it.each([Role.DizMember, Role.UacMember])('sends a %s at a location that did not sign an empty list', (role) => {
    expect(toOutput(buildProposal(), buildUser(role, 'UKF')).signedContracts).toEqual([]);
  });

  it.each([Role.Researcher, Role.RegisteringMember])('does not send the list to %s', (role) => {
    expect(toOutput(buildProposal(), buildUser(role)).signedContracts).toBeUndefined();
  });

  // The data management site gains the list only. The other location fields stay hidden from it.
  it('sends the data management site no other location field', () => {
    const output = toOutput(buildProposal(), buildUser(Role.DataManagementOffice, 'UKHD'));

    [
      'openDizChecks',
      'dizApprovedLocations',
      'openDizConditionChecks',
      'uacApprovedLocations',
      'uacApprovedLocationsCount',
      'requestedButExcludedLocations',
      'requestedButExcludedLocationsCount',
      'signedContractsCount',
      'signedContractsPendingCount',
      'additionalLocationInformation',
      'conditionalApprovals',
      'uacApprovals',
    ].forEach((field) => expect(output[field as keyof ProposalGetDto]).toBeUndefined());
  });
});
