import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { Model } from 'mongoose';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { ForbiddenException } from '@nestjs/common';
import { Location, LocationSchema } from 'src/modules/location/schema/location.schema';
import { Proposal, getProposalSchemaFactory } from '../../schema/proposal.schema';
import { KeycloakClient } from 'src/modules/user/keycloak.client';
import { FeasibilityAuthenticationClient } from 'src/modules/feasibility/feasibility-authentication.client';
import { StorageService } from 'src/modules/storage/storage.service';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { Role } from 'src/shared/enums/role.enum';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { FhirAuthenticationClient } from 'src/modules/fhir/fhir-authentication.client';
import { LocationService } from 'src/modules/location/service/location.service';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { GuideService } from 'src/modules/guide/guide.service';
import { ProposalCrudService } from '../proposal-crud.service';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { SharedService } from 'src/shared/shared.service';
import { StatusChangeService } from '../status-change.service';
import { ProposalFormService } from 'src/modules/proposal-form/proposal-form.service';
import { ProposalSyncService } from '../proposal-sync.service';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { CacheModule } from '@nestjs/cache-manager';
import { FormDefinitionService } from 'src/modules/form-definition/form-definition.service';
import { VariablesSettingsService } from 'src/modules/form-definition/variables-settings.service';
import { ResearcherDictionaryService } from 'src/modules/data-dictionary/service/researcher-dictionary.service';
import { DeliveryAcceptance } from '../../enums/data-delivery.enum';

// Same set-up and import order as proposal-data-delivery-exposure.int-spec.ts; the order avoids a circular-import
// problem that leaves ProposalFormService undefined when ProposalCrudService is resolved.
const RESEARCHER_ID = 'researcher-owner-id';
const LOCATIONS = ['UKT', 'UKHD', 'UKF', 'UKA', 'MRI'];
const SIGNED = ['UKT', 'UKA', 'UKHD'];

// The statuses in which the project page offers the data management site a manual delivery.
const DELIVERY_STATUSES = [
  ProposalStatus.ExpectDataDelivery,
  ProposalStatus.DataResearch,
  ProposalStatus.DataCorrupt,
  ProposalStatus.FinishedProject,
  ProposalStatus.ReadyToArchive,
  ProposalStatus.Archived,
];

const buildUser = (role: Role, overrides: Partial<IRequestUser> = {}): IRequestUser =>
  ({
    userId: `${role}-id`,
    firstName: role,
    lastName: 'User',
    fullName: `${role} User`,
    email: `${role.toLowerCase()}@test.com`,
    username: role.toLowerCase(),
    roles: [role],
    singleKnownRole: role,
    assignedDataSources: [],
    ...overrides,
  }) as IRequestUser;

const fdpgMember = buildUser(Role.FdpgMember);
const dataSourceMember = buildUser(Role.DataSourceMember, { assignedDataSources: [PlatformIdentifier.Mii] });
const dataManagementOffice = buildUser(Role.DataManagementOffice, { miiLocation: 'UKHD' });
const otherDataManagementOffice = buildUser(Role.DataManagementOffice, { userId: 'dmo-mri', miiLocation: 'MRI' });
const researcher = buildUser(Role.Researcher, { userId: RESEARCHER_ID, email: 'owner@test.com' });
const dizMember = (location: string) => buildUser(Role.DizMember, { userId: `diz-${location}`, miiLocation: location });
const uacMember = (location: string) => buildUser(Role.UacMember, { userId: `uac-${location}`, miiLocation: location });

const toJson = (value: unknown) => JSON.parse(JSON.stringify(value));

describeWithMongo(
  'ProposalSignedContractsExposureIT',
  [
    MongooseModule.forFeatureAsync([
      {
        name: Location.name,
        useFactory: () => LocationSchema,
      },
      {
        name: Proposal.name,
        useFactory: getProposalSchemaFactory,
        inject: [getModelToken(Location.name)],
      },
    ]),
    CacheModule.register(),
    ProposalCrudService,
    LocationService,
    { provide: DataSourceConfigService, useValue: { findOfferedFormVersion: jest.fn() } },
    { provide: GuideService, useValue: { confirmFinalCheck: jest.fn() } },
    { provide: SharedService, useValue: { deleteProposalWithDependencies: jest.fn() } },
    { provide: EventEngineService, useValue: { handleProposalStatusChange: jest.fn() } },
    { provide: StatusChangeService, useValue: { handleEffects: jest.fn() } },
    { provide: ProposalFormService, useValue: { getCurrentVersion: jest.fn().mockResolvedValue(1) } },
    { provide: ProposalSyncService, useValue: { syncProposal: jest.fn() } },
    { provide: FeasibilityAuthenticationClient, useValue: { obtainToken: jest.fn() } },
    { provide: FhirAuthenticationClient, useValue: { obtainToken: jest.fn() } },
    { provide: KeycloakClient, useValue: { obtainToken: jest.fn() } },
    { provide: StorageService, useValue: { uploadFile: jest.fn(), deleteFile: jest.fn() } },
    // The configured-form checks are out of these tests: answers and the page-3 text are taken as they are sent.
    {
      provide: FormDefinitionService,
      useValue: { checkConfiguredAnswers: jest.fn(async (part) => part.answers ?? {}) },
    },
    {
      provide: VariablesSettingsService,
      useValue: { checkText: jest.fn(async (part) => part.variableText?.trim() || undefined) },
    },
    {
      provide: ResearcherDictionaryService,
      useValue: { checkSelections: jest.fn(async (_key, selections) => selections) },
    },
  ],
  (getContext) => {
    let context: MongoTestContext;
    let proposalCrudService: ProposalCrudService;
    let proposalModel: Model<Proposal>;
    let locationModel: Model<Location>;
    let proposalId: string;

    const setStatus = async (status: ProposalStatus) => {
      await proposalModel.updateOne({ _id: proposalId }, { $set: { status } });
    };

    const read = async (user: IRequestUser) => toJson(await proposalCrudService.find(proposalId, user));

    beforeEach(async () => {
      context = getContext();
      proposalCrudService = context.app.get<ProposalCrudService>(ProposalCrudService);
      proposalModel = context.app.get<Model<Proposal>>(getModelToken(Proposal.name));
      locationModel = context.app.get<Model<Location>>(getModelToken(Location.name));

      for (const location of LOCATIONS) {
        await locationModel.create({
          _id: location,
          externalCode: location,
          display: location,
          consortium: 'consortium',
          dataIntegrationCenter: true,
          dataManagementCenter: location === 'UKHD' || location === 'MRI',
          deprecated: false,
        });
      }

      const created = await proposalModel.create({
        projectAbbreviation: 'SIGNED-EXPOSURE',
        status: ProposalStatus.ExpectDataDelivery,
        selectedDataSources: [PlatformIdentifier.Mii],
        ownerId: RESEARCHER_ID,
        ownerName: 'Researcher User',
        owner: {
          id: RESEARCHER_ID,
          firstName: 'Researcher',
          lastName: 'User',
          email: 'owner@test.com',
          username: 'researcher',
          role: Role.Researcher,
        },
        signedContracts: SIGNED,
        requestedButExcludedLocations: ['UKF'],
        dataDelivery: { dataManagementSite: 'UKHD', acceptance: DeliveryAcceptance.ACCEPTED, deliveryInfos: [] },
      });
      proposalId = created._id.toString();
    });

    describe('the data management site of the project', () => {
      it.each(DELIVERY_STATUSES)('receives every location that signed the contract in %s', async (status) => {
        await setStatus(status);

        const result = await read(dataManagementOffice);

        expect(result.signedContracts).toEqual(SIGNED);
      });

      it('receives locations other than its own', async () => {
        await proposalModel.updateOne({ _id: proposalId }, { $set: { signedContracts: ['UKT', 'UKA'] } });

        const result = await read(dataManagementOffice);

        expect(result.signedContracts).toEqual(['UKT', 'UKA']);
      });

      it('receives an empty list when no location signed', async () => {
        await proposalModel.updateOne({ _id: proposalId }, { $set: { signedContracts: [] } });

        const result = await read(dataManagementOffice);

        expect(result.signedContracts).toEqual([]);
      });

      it('receives no other location field', async () => {
        const result = await read(dataManagementOffice);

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
        ].forEach((field) => expect(result).not.toHaveProperty(field));
      });
    });

    it('another data management site still cannot open the project', async () => {
      await expect(proposalCrudService.find(proposalId, otherDataManagementOffice)).rejects.toThrow(ForbiddenException);
    });

    it.each([
      ['FdpgMember', fdpgMember],
      ['DataSourceMember', dataSourceMember],
    ])('%s still receives every location that signed the contract', async (_name, user) => {
      const result = await read(user);

      expect(result.signedContracts).toEqual(SIGNED);
    });

    it.each(['UKT', 'UKA', 'UKHD'])('a DIZ member at %s still receives its own location only', async (location) => {
      const result = await read(dizMember(location));

      expect(result.signedContracts).toEqual([location]);
    });

    it.each(['UKT', 'UKA', 'UKHD'])('a UAC member at %s still receives its own location only', async (location) => {
      const result = await read(uacMember(location));

      expect(result.signedContracts).toEqual([location]);
    });

    it.each([
      ['DIZ', dizMember('UKF')],
      ['UAC', uacMember('UKF')],
    ])('a %s member at a location that did not sign still receives an empty list', async (_name, user) => {
      const result = await read(user);

      expect(result.signedContracts).toEqual([]);
    });

    it('the researcher still does not receive the list', async () => {
      const result = await read(researcher);

      expect(result).not.toHaveProperty('signedContracts');
      expect(result.signedContractsCount).toBeDefined();
    });
  },
);
