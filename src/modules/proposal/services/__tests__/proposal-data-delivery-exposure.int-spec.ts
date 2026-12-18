import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { Model } from 'mongoose';
import { getModelToken } from '@nestjs/mongoose';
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
import { MongooseModule } from '@nestjs/mongoose';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { CacheModule } from '@nestjs/cache-manager';
import { FormDefinitionService } from 'src/modules/form-definition/form-definition.service';
import { VariablesSettingsService } from 'src/modules/form-definition/variables-settings.service';
import { ResearcherDictionaryService } from 'src/modules/data-dictionary/service/researcher-dictionary.service';
import { DeliveryAcceptance, SubDeliveryStatus } from '../../enums/data-delivery.enum';
import { DeliveryInfoStatus } from '../../enums/delivery-info-status.enum';

const RESEARCHER_ID = 'researcher-owner-id';
const RESULT_URL = 'https://dms.example.org/results/d1';
const FHIR_TASK_ID = 'fhir-task-d1';
const FHIR_BUSINESS_KEY = 'fhir-business-key-d1';

const LOCATIONS = ['UKT', 'UKHD', 'UKF', 'UKA'];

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
const researcher = buildUser(Role.Researcher, { userId: RESEARCHER_ID, email: 'owner@test.com' });
const dizMember = (location: string) =>
  buildUser(Role.DizMember, { userId: `diz-${location}`, miiLocation: location, email: `diz-${location}@test.com` });
const uacMember = buildUser(Role.UacMember, { miiLocation: 'UKT' });

const FULL_ACCESS_USERS: [string, IRequestUser][] = [
  ['FdpgMember', fdpgMember],
  ['DataSourceMember', dataSourceMember],
  ['DataManagementOffice', dataManagementOffice],
  ['Researcher', researcher],
];

const subDelivery = (location: string, status: SubDeliveryStatus) => ({ location, status });

const dataDeliveryFixture = () => ({
  dataManagementSite: 'UKHD',
  acceptance: DeliveryAcceptance.ACCEPTED,
  deliveryInfos: [
    {
      name: 'D1',
      deliveryDate: new Date('2026-10-01T00:00:00.000Z'),
      status: DeliveryInfoStatus.RESULTS_AVAILABLE,
      dms: 'UKHD',
      manualEntry: false,
      resultUrl: RESULT_URL,
      fhirTaskId: FHIR_TASK_ID,
      fhirBusinessKey: FHIR_BUSINESS_KEY,
      subDeliveries: [
        subDelivery('UKT', SubDeliveryStatus.DELIVERED),
        subDelivery('UKHD', SubDeliveryStatus.ACCEPTED),
        subDelivery('UKA', SubDeliveryStatus.REPEATED),
      ],
    },
    {
      name: 'D2',
      deliveryDate: new Date('2026-10-02T00:00:00.000Z'),
      status: DeliveryInfoStatus.CANCELED,
      dms: 'UKHD',
      manualEntry: true,
      subDeliveries: [
        subDelivery('UKT', SubDeliveryStatus.ACCEPTED),
        subDelivery('UKHD', SubDeliveryStatus.CANCELED),
        subDelivery('UKA', SubDeliveryStatus.CANCELED),
      ],
    },
    {
      name: 'D3',
      deliveryDate: new Date('2026-10-03T00:00:00.000Z'),
      status: DeliveryInfoStatus.PENDING,
      dms: 'UKHD',
      manualEntry: false,
      subDeliveries: [subDelivery('UKHD', SubDeliveryStatus.PENDING)],
    },
  ],
});

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : value);

// Builds the expected JSON key by key from the stored document, so that any extra key in a response fails.
const expectedSubDelivery = (stored: any) => ({
  _id: stored._id.toString(),
  location: stored.location,
  status: stored.status,
  createdAt: iso(stored.createdAt),
  updatedAt: iso(stored.updatedAt),
});

const expectedFullDeliveryInfo = (stored: any) => ({
  _id: stored._id.toString(),
  name: stored.name,
  deliveryDate: iso(stored.deliveryDate),
  status: stored.status,
  subDeliveries: stored.subDeliveries.map(expectedSubDelivery),
  lastSynced: iso(stored.lastSynced),
  createdAt: iso(stored.createdAt),
  updatedAt: iso(stored.updatedAt),
  dms: stored.dms,
  manualEntry: stored.manualEntry,
  ...(stored.resultUrl !== undefined ? { resultUrl: stored.resultUrl } : {}),
});

const expectedFullDataDelivery = (stored: any) => ({
  dataManagementSite: stored.dataManagementSite,
  acceptance: stored.acceptance,
  deliveryInfos: stored.deliveryInfos.map(expectedFullDeliveryInfo),
  createdAt: iso(stored.createdAt),
  updatedAt: iso(stored.updatedAt),
});

const toJson = (value: unknown) => JSON.parse(JSON.stringify(value));

describeWithMongo(
  'ProposalDataDeliveryExposureIT',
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

    const storedDataDelivery = async () => {
      const stored = await proposalModel.findById(proposalId).lean();
      return stored.dataDelivery;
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
          dataManagementCenter: location === 'UKHD',
          deprecated: false,
        });
      }

      const created = await proposalModel.create({
        projectAbbreviation: 'DELIVERY-EXPOSURE',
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
        signedContracts: ['UKT', 'UKHD', 'UKA'],
        requestedButExcludedLocations: ['UKF'],
        dataDelivery: dataDeliveryFixture(),
      });
      proposalId = created._id.toString();
    });

    describe('roles with full access to the delivery data', () => {
      it.each(
        FULL_ACCESS_USERS.flatMap(([name, user]) => [
          [name, ProposalStatus.ExpectDataDelivery, user],
          [name, ProposalStatus.Archived, user],
        ]) as [string, ProposalStatus, IRequestUser][],
      )('%s receives every delivery and row unchanged in %s', async (_name, status, user) => {
        await setStatus(status);

        const result = await read(user);

        expect(result.dataDelivery).toEqual(expectedFullDataDelivery(await storedDataDelivery()));
        expect(result.dataDelivery.deliveryInfos).toHaveLength(3);
        expect(result.dataDelivery.deliveryInfos[0].resultUrl).toBe(RESULT_URL);

        const serialised = JSON.stringify(result.dataDelivery);
        expect(serialised).not.toContain('fhirTaskId');
        expect(serialised).not.toContain('fhirBusinessKey');
        expect(serialised).not.toContain('deliveredLocationCount');
        expect(serialised).not.toContain('locationCount');
      });
    });

    it('a UAC member receives no data delivery', async () => {
      const result = await read(uacMember);

      expect(result).not.toHaveProperty('dataDelivery');
    });

    describe('DIZ members', () => {
      const LOCATION_STATUSES = [
        ProposalStatus.ExpectDataDelivery,
        ProposalStatus.DataResearch,
        ProposalStatus.DataCorrupt,
        ProposalStatus.FinishedProject,
        ProposalStatus.ReadyToArchive,
        ProposalStatus.Archived,
      ];

      const expectedLocationDeliveryInfo = (
        stored: any,
        location: string,
        deliveredLocationCount: number,
        locationCount: number,
      ) => ({
        _id: stored._id.toString(),
        name: stored.name,
        deliveryDate: iso(stored.deliveryDate),
        status: stored.status,
        dms: stored.dms,
        manualEntry: stored.manualEntry,
        lastSynced: iso(stored.lastSynced),
        createdAt: iso(stored.createdAt),
        updatedAt: iso(stored.updatedAt),
        subDeliveries: stored.subDeliveries.filter((row: any) => row.location === location).map(expectedSubDelivery),
        deliveredLocationCount,
        locationCount,
      });

      const expectedLocationDataDelivery = (stored: any, deliveryInfos: unknown[]) => ({
        dataManagementSite: stored.dataManagementSite,
        acceptance: stored.acceptance,
        createdAt: iso(stored.createdAt),
        updatedAt: iso(stored.updatedAt),
        deliveryInfos,
      });

      const rowsOf = (result: any) =>
        result.dataDelivery.deliveryInfos.map((info: any) => ({
          name: info.name,
          rows: info.subDeliveries.map((row: any) => [row.location, row.status]),
          counts: [info.deliveredLocationCount, info.locationCount],
        }));

      it('a DIZ member at UKT receives its own rows of D1 and D2 with the counts', async () => {
        const stored = await storedDataDelivery();
        const [d1, d2] = stored.deliveryInfos;

        const result = await read(dizMember('UKT'));

        expect(result.dataDelivery).toEqual(
          expectedLocationDataDelivery(stored, [
            expectedLocationDeliveryInfo(d1, 'UKT', 2, 3),
            expectedLocationDeliveryInfo(d2, 'UKT', 1, 1),
          ]),
        );
        expect(rowsOf(result)).toEqual([
          { name: 'D1', rows: [['UKT', SubDeliveryStatus.DELIVERED]], counts: [2, 3] },
          { name: 'D2', rows: [['UKT', SubDeliveryStatus.ACCEPTED]], counts: [1, 1] },
        ]);
        expect(result.dataDelivery.deliveryInfos[0]).not.toHaveProperty('resultUrl');
      });

      it('a DIZ member at UKHD receives its own rows of D1, D2 and D3', async () => {
        const result = await read(dizMember('UKHD'));

        expect(rowsOf(result)).toEqual([
          { name: 'D1', rows: [['UKHD', SubDeliveryStatus.ACCEPTED]], counts: [2, 3] },
          { name: 'D2', rows: [['UKHD', SubDeliveryStatus.CANCELED]], counts: [1, 1] },
          { name: 'D3', rows: [['UKHD', SubDeliveryStatus.PENDING]], counts: [0, 1] },
        ]);
      });

      it('a DIZ member at UKA receives its own rows of D1 and D2', async () => {
        const result = await read(dizMember('UKA'));

        expect(rowsOf(result)).toEqual([
          { name: 'D1', rows: [['UKA', SubDeliveryStatus.REPEATED]], counts: [2, 3] },
          { name: 'D2', rows: [['UKA', SubDeliveryStatus.CANCELED]], counts: [1, 1] },
        ]);
      });

      it('a DIZ member at a location in no delivery receives an empty delivery list', async () => {
        const stored = await storedDataDelivery();

        const result = await read(dizMember('UKF'));

        expect(result.dataDelivery).toEqual(expectedLocationDataDelivery(stored, []));
      });

      it.each(LOCATIONS)('a DIZ member at %s receives no other location and no hidden field', async (location) => {
        const result = await read(dizMember(location));

        const rows = result.dataDelivery.deliveryInfos.flatMap((info: any) => info.subDeliveries);
        rows.forEach((row: any) => expect(row.location).toBe(location));

        const serialised = JSON.stringify(result);
        expect(serialised).not.toContain('resultUrl');
        expect(serialised).not.toContain(RESULT_URL);
        expect(serialised).not.toContain('fhirTaskId');
        expect(serialised).not.toContain(FHIR_TASK_ID);
        expect(serialised).not.toContain('fhirBusinessKey');
        expect(serialised).not.toContain(FHIR_BUSINESS_KEY);
      });

      it.each(LOCATION_STATUSES)('a DIZ member receives the data delivery in %s', async (status) => {
        await setStatus(status);

        const result = await read(dizMember('UKT'));

        expect(result.dataDelivery.deliveryInfos).toHaveLength(2);
      });

      it.each([ProposalStatus.LocationCheck, ProposalStatus.Contracting, ProposalStatus.Rejected])(
        'a DIZ member receives no data delivery in %s',
        async (status) => {
          await setStatus(status);

          const result = await read(dizMember('UKT'));

          expect(result).not.toHaveProperty('dataDelivery');
        },
      );

      it('the rest of the DIZ response does not depend on the delivery data', async () => {
        const user = dizMember('UKT');
        const withDelivery = await read(user);

        await proposalModel.updateOne({ _id: proposalId }, { $unset: { dataDelivery: 1 } });
        const withoutDelivery = await read(user);

        expect(withDelivery).toHaveProperty('dataDelivery');
        expect(withoutDelivery).not.toHaveProperty('dataDelivery');
        delete withDelivery.dataDelivery;
        expect(withDelivery).toEqual(withoutDelivery);
      });
    });
  },
);
