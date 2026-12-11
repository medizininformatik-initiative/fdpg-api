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
import { ProposalCrudService } from '../proposal-crud.service';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { SharedService } from 'src/shared/shared.service';
import { StatusChangeService } from '../status-change.service';
import { ProposalFormService } from 'src/modules/proposal-form/proposal-form.service';
import { ProposalSyncService } from '../proposal-sync.service';
import { MongooseModule } from '@nestjs/mongoose';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { CacheModule } from '@nestjs/cache-manager';
import { BadRequestException } from '@nestjs/common';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { ProposalType } from '../../enums/proposal-type.enum';
import { LEGACY_DIFE_NOT_OFFERED_MESSAGE, LEGACY_DIFE_READ_ONLY_MESSAGE } from '../../utils/legacy-dife.util';
import { GuideService } from 'src/modules/guide/guide.service';
import { GuideVersion, GuideVersionSchema } from 'src/modules/guide/schema/guide-version.schema';
import { GuideBlockType } from 'src/modules/guide/enum/guide.enum';
import { ConflictException } from '@nestjs/common';

// Mock services
const mockEventEngineService = {
  handleProposalStatusChange: jest.fn().mockResolvedValue(undefined),
};

const mockStorageService = {
  uploadFile: jest.fn().mockResolvedValue('upload-id'),
  deleteFile: jest.fn().mockResolvedValue(undefined),
};

const mockStatusChangeService = {
  handleEffects: jest.fn().mockResolvedValue(undefined),
  updateLinkedRegistration: jest.fn().mockResolvedValue(undefined),
};

const mockProposalFormService = {
  getCurrentVersion: jest.fn().mockResolvedValue(1),
};

const mockProposalSyncService = {
  syncProposal: jest.fn().mockResolvedValue(undefined),
};

// Page 1 offers GEMTEX with form version 3; every other key cannot be chosen.
const mockDataSourceConfigService = {
  findOfferedFormVersion: jest.fn(),
};

const mockSharedService = {
  deleteProposalWithDependencies: jest.fn().mockImplementation(async (proposal) => {
    // Actually delete the proposal to make tests work
    await proposal.deleteOne();
  }),
};

describeWithMongo(
  'ProposalCrudServiceIT',
  [
    // Register both schemas together in one async module to ensure proper dependency resolution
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
      {
        name: GuideVersion.name,
        useFactory: () => GuideVersionSchema,
      },
    ]),
    CacheModule.register(),
    ProposalCrudService,
    LocationService,
    { provide: SharedService, useValue: mockSharedService },
    { provide: EventEngineService, useValue: mockEventEngineService },
    { provide: StatusChangeService, useValue: mockStatusChangeService },
    { provide: ProposalFormService, useValue: mockProposalFormService },
    { provide: ProposalSyncService, useValue: mockProposalSyncService },
    { provide: FeasibilityAuthenticationClient, useValue: { obtainToken: jest.fn() } },
    { provide: FhirAuthenticationClient, useValue: { obtainToken: jest.fn() } },
    { provide: KeycloakClient, useValue: { obtainToken: jest.fn() } },
    { provide: StorageService, useValue: mockStorageService },
    { provide: DataSourceConfigService, useValue: mockDataSourceConfigService },
    GuideService,
  ],
  (getContext) => {
    let context: MongoTestContext;
    let locationService: LocationService;
    let locationModel: Model<Location>;
    let proposalCrudService: ProposalCrudService;
    let proposalModel: Model<Proposal>;

    const mockUser: IRequestUser = {
      userId: '51b933c7-d3d9-4617-9400-45a44b387326',
      firstName: 'Test',
      lastName: 'User',
      email: 'test@test.com',
      username: 'testuser',
      fullName: 'Test User',
      roles: [Role.Researcher],
      miiLocation: 'UKL',
      singleKnownRole: Role.Researcher,
    } as IRequestUser;

    beforeEach(async () => {
      context = getContext();

      locationService = context.app.get<LocationService>(LocationService);
      locationModel = context.app.get<Model<Location>>(getModelToken(Location.name));

      proposalCrudService = context.app.get<ProposalCrudService>(ProposalCrudService);
      proposalModel = context.app.get<Model<Proposal>>(getModelToken(Proposal.name));

      // Clear all mocks
      jest.clearAllMocks();
      mockDataSourceConfigService.findOfferedFormVersion.mockImplementation(async (key: string) =>
        key === 'GEMTEX' ? 3 : undefined,
      );

      // Create a test location for all tests
      await locationModel.create({
        _id: 'UKL',
        externalCode: 'UKL',
        display: 'UKL',
        consortium: 'consortium',
        dataIntegrationCenter: false,
        dataManagementCenter: false,
        deprecated: false,
      });
    });

    it('should create and retrieve a proposal via service', async () => {
      const createDto = {
        projectAbbreviation: 'RETRIEVE-TEST',
        status: ProposalStatus.Draft,
        selectedDataSources: [PlatformIdentifier.Mii],
      };

      const created = await proposalCrudService.create(createDto as any, mockUser);
      const found = await proposalCrudService.findDocument(created._id.toString(), mockUser);

      expect(found).toBeDefined();
      expect(found.projectAbbreviation).toBe('RETRIEVE-TEST');
      expect(found.status).toBe(ProposalStatus.Draft);
    });

    it('should create a proposal via service', async () => {
      const createDto = {
        projectAbbreviation: 'TEST-001',
        status: ProposalStatus.Draft,
        selectedDataSources: [PlatformIdentifier.Mii],
      };

      const result = await proposalCrudService.create(createDto as any, mockUser);

      expect(result).toBeDefined();
      expect(result.projectAbbreviation).toBe('TEST-001');
      expect(mockProposalFormService.getCurrentVersion).toHaveBeenCalled();
    });

    it('should find a proposal by ID via service', async () => {
      const createDto = {
        projectAbbreviation: 'FIND-TEST',
        status: ProposalStatus.Draft,
        selectedDataSources: [PlatformIdentifier.Mii],
      };

      const created = await proposalCrudService.create(createDto as any, mockUser);
      const found = await proposalCrudService.findDocument(created._id.toString(), mockUser);

      expect(found).toBeDefined();
      expect(found.projectAbbreviation).toBe('FIND-TEST');
    });

    it('should update a proposal via service', async () => {
      const createDto = {
        projectAbbreviation: 'UPDATE-TEST',
        status: ProposalStatus.Draft,
        selectedDataSources: [PlatformIdentifier.Mii],
      };

      const created = await proposalCrudService.create(createDto as any, mockUser);

      const updateDto = {
        _id: created._id.toString(),
        projectAbbreviation: 'UPDATED-TEST',
        status: created.status,
      };

      await proposalCrudService.update(created._id.toString(), updateDto as any, mockUser);

      const updated = await proposalCrudService.findDocument(created._id.toString(), mockUser);
      expect(updated.projectAbbreviation).toBe('UPDATED-TEST');
    });

    it('should delete a proposal via service', async () => {
      const createDto = {
        projectAbbreviation: 'DELETE-TEST',
        status: ProposalStatus.Draft,
        selectedDataSources: [PlatformIdentifier.Mii],
      };

      const created = await proposalCrudService.create(createDto as any, mockUser);

      await proposalCrudService.delete(created._id.toString(), mockUser);

      // Verify deletion by trying to find it
      await expect(proposalCrudService.findDocument(created._id.toString(), mockUser)).rejects.toThrow();
    });

    it('should create and retrieve multiple proposals via service', async () => {
      // Create multiple proposals via service
      const createdIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const createDto = {
          projectAbbreviation: `MULTI-${i}`,
          status: ProposalStatus.Draft,
          selectedDataSources: [PlatformIdentifier.Mii],
        };
        const created = await proposalCrudService.create(createDto as any, mockUser);
        createdIds.push(created._id.toString());
      }

      // Verify each proposal can be retrieved
      for (const id of createdIds) {
        const found = await proposalCrudService.findDocument(id, mockUser);
        expect(found).toBeDefined();
        expect(found._id.toString()).toBe(id);
      }

      expect(createdIds.length).toBe(3);
    });

    it('should create proposals with different statuses via service', async () => {
      const draftDto = {
        projectAbbreviation: 'STATUS-DRAFT',
        status: ProposalStatus.Draft,
        selectedDataSources: [PlatformIdentifier.Mii],
      };
      const draftProposal = await proposalCrudService.create(draftDto as any, mockUser);

      const checkDto = {
        projectAbbreviation: 'STATUS-CHECK',
        status: ProposalStatus.FdpgCheck,
        selectedDataSources: [PlatformIdentifier.Mii],
      };
      const checkProposal = await proposalCrudService.create(checkDto as any, mockUser);

      // Verify both proposals were created with correct statuses
      const foundDraft = await proposalCrudService.findDocument(draftProposal._id.toString(), mockUser);
      expect(foundDraft.status).toBe(ProposalStatus.Draft);

      const foundCheck = await proposalCrudService.findDocument(checkProposal._id.toString(), mockUser);
      expect(foundCheck.status).toBe(ProposalStatus.FdpgCheck);
    });

    describe('the retired built-in DIfE (FDPG-26)', () => {
      /** An old DIfE application, stored the way the API stored it before delivery A. */
      const insertOldDifeApplication = async (abbreviation: string, selectedDataSources: PlatformIdentifier[]) =>
        proposalModel.create({
          projectAbbreviation: abbreviation,
          status: ProposalStatus.Draft,
          platform: PlatformIdentifier.LegacyDife,
          selectedDataSources,
          dataSourceLocaleId: `DIFE_${abbreviation}`,
          owner: { id: mockUser.userId, email: mockUser.email },
          ownerId: mockUser.userId,
          participants: [],
          version: { mayor: 0, minor: 0 },
        });

      it('refuses DIFE in a new application, alone or with MII', async () => {
        for (const selectedDataSources of [[PlatformIdentifier.LegacyDife], [PlatformIdentifier.Mii, 'DIFE']]) {
          await expect(
            proposalCrudService.create(
              { projectAbbreviation: 'DIFE-NEW', status: ProposalStatus.Draft, selectedDataSources } as any,
              mockUser,
            ),
          ).rejects.toThrow(LEGACY_DIFE_NOT_OFFERED_MESSAGE);
        }
        expect(await proposalModel.countDocuments({ projectAbbreviation: 'DIFE-NEW' })).toBe(0);
      });

      it('generates no DIfE case number any more', async () => {
        await proposalCrudService.create(
          { projectAbbreviation: 'MII-ONLY', status: ProposalStatus.Draft, selectedDataSources: ['MII'] } as any,
          mockUser,
        );
        const created = await proposalModel.findOne({ projectAbbreviation: 'MII-ONLY' });
        expect(created.dataSourceLocaleId).toBeUndefined();
      });

      it('refuses adding DIFE to an application that does not hold it', async () => {
        const created = await proposalCrudService.create(
          { projectAbbreviation: 'MII-ADD', status: ProposalStatus.Draft, selectedDataSources: ['MII'] } as any,
          mockUser,
        );
        const id = created._id.toString();
        await expect(
          proposalCrudService.update(
            id,
            { _id: id, status: ProposalStatus.Draft, selectedDataSources: ['MII', 'DIFE'] } as any,
            mockUser,
          ),
        ).rejects.toThrow(LEGACY_DIFE_NOT_OFFERED_MESSAGE);
        expect((await proposalModel.findById(id)).selectedDataSources).toEqual(['MII']);
      });

      it('keeps old DIfE applications, mixed ones included, read-only for the researcher', async () => {
        for (const [abbreviation, sources] of [
          ['OLD-DIFE', [PlatformIdentifier.LegacyDife]],
          ['OLD-MIXED', [PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife]],
        ] as const) {
          const old = await insertOldDifeApplication(abbreviation, [...sources]);
          const id = old._id.toString();

          const opened = await proposalCrudService.find(id, mockUser);
          expect(opened.projectAbbreviation).toBe(abbreviation);

          await expect(
            proposalCrudService.update(
              id,
              { _id: id, status: ProposalStatus.FdpgCheck, selectedDataSources: [...sources] } as any,
              mockUser,
            ),
          ).rejects.toThrow(LEGACY_DIFE_READ_ONLY_MESSAGE);
          await expect(proposalCrudService.findDocument(id, mockUser, undefined, true)).rejects.toThrow(
            BadRequestException,
          );
          expect((await proposalModel.findById(id)).status).toBe(ProposalStatus.Draft);
        }
      });

      it('leaves the FDPG office able to change an old DIfE application', async () => {
        const fdpgUser = {
          ...mockUser,
          userId: 'fdpg-office-user',
          roles: [Role.FdpgMember],
          singleKnownRole: Role.FdpgMember,
          assignedDataSources: [PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife],
        } as IRequestUser;
        const old = await insertOldDifeApplication('OLD-OFFICE', [PlatformIdentifier.LegacyDife]);
        await proposalModel.updateOne({ _id: old._id }, { status: ProposalStatus.FdpgCheck });

        const opened = await proposalCrudService.findDocument(old._id.toString(), fdpgUser, undefined, true);
        expect(opened.projectAbbreviation).toBe('OLD-OFFICE');
      });

      it('lets the researcher delete an old DIfE draft', async () => {
        const old = await insertOldDifeApplication('OLD-DELETE', [PlatformIdentifier.LegacyDife]);
        await proposalCrudService.delete(old._id.toString(), mockUser);
        expect(await proposalModel.findById(old._id)).toBeNull();
      });

      it('refuses duplicating an old DIfE application, because the copy would be a new one', async () => {
        const old = await insertOldDifeApplication('OLD-COPY', [PlatformIdentifier.LegacyDife]);
        await expect(proposalCrudService.duplicate(old._id.toString(), mockUser)).rejects.toThrow(
          LEGACY_DIFE_NOT_OFFERED_MESSAGE,
        );
      });
    });

    describe('configured data sources on page 1 (FDPG-26)', () => {
      const createDraft = (abbreviation: string, extra: Record<string, unknown> = {}) =>
        proposalCrudService.create(
          {
            projectAbbreviation: abbreviation,
            status: ProposalStatus.Draft,
            selectedDataSources: [],
            ...extra,
          } as any,
          mockUser,
        );

      it('adds an offered data source with its released form version, whatever the client sends', async () => {
        const created = await createDraft('CONF-ADD');
        const id = created._id.toString();
        await proposalCrudService.update(
          id,
          {
            _id: id,
            status: ProposalStatus.Draft,
            selectedDataSources: [],
            configuredDataSources: [{ key: 'gemtex', formVersion: 99, answers: {} }],
          } as any,
          mockUser,
        );
        const stored = await proposalModel.findById(id).lean();
        expect(stored.configuredDataSources).toEqual([expect.objectContaining({ key: 'GEMTEX', formVersion: 3 })]);
        expect(stored.selectedDataSources).toEqual([]);
        expect(stored.platform).toBe(PlatformIdentifier.Mii);
      });

      it('keeps the form version the application started with', async () => {
        const created = await createDraft('CONF-KEEP', {
          configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
        });
        const id = created._id.toString();
        mockDataSourceConfigService.findOfferedFormVersion.mockResolvedValue(undefined);
        await proposalCrudService.update(
          id,
          {
            _id: id,
            status: ProposalStatus.Draft,
            selectedDataSources: [],
            configuredDataSources: [{ key: 'GEMTEX', formVersion: 7, answers: { a: 'b' } }],
          } as any,
          mockUser,
        );
        const stored = await proposalModel.findById(id).lean();
        expect(stored.configuredDataSources).toEqual([{ key: 'GEMTEX', formVersion: 3, answers: { a: 'b' } }]);
      });

      it('refuses a data source researchers cannot choose', async () => {
        await expect(
          createDraft('CONF-HIDDEN', { configuredDataSources: [{ key: 'PAUSED', formVersion: 1, answers: {} }] }),
        ).rejects.toThrow('cannot be chosen');
      });

      it('refuses mixing MII with a configured data source, and two configured data sources', async () => {
        await expect(
          createDraft('CONF-MIX', {
            selectedDataSources: [PlatformIdentifier.Mii],
            configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
          }),
        ).rejects.toThrow('cannot combine them');
        await expect(
          createDraft('CONF-TWO', {
            configuredDataSources: [
              { key: 'GEMTEX', formVersion: 1, answers: {} },
              { key: 'DIFE', formVersion: 1, answers: {} },
            ],
          }),
        ).rejects.toThrow('at most one configured data source');

        const created = await createDraft('CONF-LATER', {
          configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
        });
        const id = created._id.toString();
        await expect(
          proposalCrudService.update(
            id,
            {
              _id: id,
              status: ProposalStatus.Draft,
              selectedDataSources: [PlatformIdentifier.Mii],
              configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
            } as any,
            mockUser,
          ),
        ).rejects.toThrow('cannot combine them');
      });

      it('refuses a configured data source in a registering form', async () => {
        await expect(
          createDraft('CONF-REG', {
            type: ProposalType.RegisteringForm,
            configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
          }),
        ).rejects.toThrow('registering form');
      });

      it('treats a configured data source with the key DIFE as a new application, not an old DIfE one', async () => {
        mockDataSourceConfigService.findOfferedFormVersion.mockResolvedValue(1);
        const created = await createDraft('CONF-DIFE', {
          configuredDataSources: [{ key: 'DIFE', formVersion: 1, answers: {} }],
        });
        const id = created._id.toString();
        await proposalCrudService.update(
          id,
          {
            _id: id,
            status: ProposalStatus.Draft,
            selectedDataSources: [],
            configuredDataSources: [{ key: 'DIFE', formVersion: 1, answers: { q: 'text' } }],
          } as any,
          mockUser,
        );
        const stored = await proposalModel.findById(id).lean();
        expect(stored.selectedDataSources).toEqual([]);
        expect(stored.configuredDataSources[0].answers).toEqual({ q: 'text' });
        expect(stored.dataSourceLocaleId).toBeUndefined();
      });
    });

    describe('the hand-in of a configured application on page 9 (FDPG-6)', () => {
      const configuredParts = [{ key: 'GEMTEX', formVersion: 3, answers: {} }];
      let guideService: GuideService;
      let guideVersionModel: Model<GuideVersion>;

      const createConfiguredDraft = async (projectAbbreviation: string) => {
        const created = await proposalCrudService.create(
          {
            projectAbbreviation,
            status: ProposalStatus.Draft,
            selectedDataSources: [],
            configuredDataSources: configuredParts,
          } as any,
          mockUser,
        );
        return created._id.toString();
      };

      const handIn = (id: string, finalCheck: unknown, body: Record<string, unknown> = {}) =>
        proposalCrudService.update(
          id,
          { _id: id, status: ProposalStatus.FdpgCheck, selectedDataSources: [], finalCheck, ...body } as any,
          mockUser,
        );

      /** Releases one guide version with two statements and returns their ids. */
      const releaseStatements = async (): Promise<string[]> => {
        await guideService.saveDraft(
          {
            blocks: [{ type: GuideBlockType.Heading, text: { de: 'Leitfaden', en: 'Guide' } }],
            statements: [
              { text: { de: '<p>Ja</p>', en: '<p>Yes</p>' } },
              { text: { de: '<p>Auch</p>', en: '<p>Also</p>' } },
            ],
          },
          { userId: 'admin' },
        );
        const released = await guideService.deployDraft({ userId: 'admin' });
        return released.statements.map((statement) => statement.statementId);
      };

      beforeEach(async () => {
        guideService = context.app.get<GuideService>(GuideService);
        guideVersionModel = context.app.get<Model<GuideVersion>>(getModelToken(GuideVersion.name));
        await guideVersionModel.deleteMany({});
      });

      it('stores the confirmed statements with the application when every statement is ticked', async () => {
        const ids = await releaseStatements();
        const id = await createConfiguredDraft('CONF-HANDIN-OK');

        const result = await handIn(id, { guideVersion: 1, confirmedStatementIds: ids });

        const stored = await proposalModel.findById(id).lean();
        expect(stored.status).toBe(ProposalStatus.FdpgCheck);
        expect(stored.finalCheckConfirmations).toHaveLength(1);
        expect(stored.finalCheckConfirmations[0]).toEqual(
          expect.objectContaining({
            guideVersion: 1,
            confirmedBy: mockUser.userId,
            statements: [
              expect.objectContaining({ statementId: ids[0], text: { de: '<p>Ja</p>', en: '<p>Yes</p>' } }),
              expect.objectContaining({ statementId: ids[1], text: { de: '<p>Auch</p>', en: '<p>Also</p>' } }),
            ],
          }),
        );
        expect(stored).not.toHaveProperty('finalCheck');
        expect(result.finalCheckConfirmations).toHaveLength(1);
      });

      it('refuses the hand-in while a statement is not ticked, and keeps the draft as it was', async () => {
        const ids = await releaseStatements();
        const id = await createConfiguredDraft('CONF-HANDIN-MISSING');

        for (const finalCheck of [undefined, { guideVersion: 1, confirmedStatementIds: [ids[0]] }]) {
          await expect(handIn(id, finalCheck)).rejects.toThrow();
        }
        // Dropping the data source in the same call does not get round the check.
        await expect(
          handIn(id, { guideVersion: 1, confirmedStatementIds: [] }, { configuredDataSources: [] }),
        ).rejects.toThrow(BadRequestException);

        const stored = await proposalModel.findById(id).lean();
        expect(stored.status).toBe(ProposalStatus.Draft);
        expect(stored.configuredDataSources).toHaveLength(1);
        expect(stored.finalCheckConfirmations).toBeUndefined();
      });

      it('refuses the hand-in with 409 when the statements changed since page 9 was opened', async () => {
        const ids = await releaseStatements();
        await releaseStatements();
        const id = await createConfiguredDraft('CONF-HANDIN-OLD');

        await expect(handIn(id, { guideVersion: 1, confirmedStatementIds: ids })).rejects.toThrow(ConflictException);
        expect((await proposalModel.findById(id).lean()).status).toBe(ProposalStatus.Draft);
      });

      it('hands in without a confirmation while no statements are released', async () => {
        const id = await createConfiguredDraft('CONF-HANDIN-NONE');

        await handIn(id, { confirmedStatementIds: [] });

        const stored = await proposalModel.findById(id).lean();
        expect(stored.status).toBe(ProposalStatus.FdpgCheck);
        expect(stored.finalCheckConfirmations).toBeUndefined();
      });

      it('refuses creating a configured application that is handed in at once, and stores nothing', async () => {
        await expect(
          proposalCrudService.create(
            {
              projectAbbreviation: 'CONF-SUBMIT-NEW',
              status: ProposalStatus.FdpgCheck,
              selectedDataSources: [],
              configuredDataSources: configuredParts,
            } as any,
            mockUser,
          ),
        ).rejects.toThrow('on page 9');
        expect(await proposalModel.countDocuments({ projectAbbreviation: 'CONF-SUBMIT-NEW' })).toBe(0);
      });

      it('leaves the hand-in of an MII application as today, also with released statements', async () => {
        await releaseStatements();
        const created = await proposalCrudService.create(
          { projectAbbreviation: 'MII-SUBMIT-PUT', status: ProposalStatus.Draft, selectedDataSources: ['MII'] } as any,
          mockUser,
        );
        const id = created._id.toString();

        await proposalCrudService.update(
          id,
          { _id: id, status: ProposalStatus.FdpgCheck, selectedDataSources: ['MII'] } as any,
          mockUser,
        );

        const stored = await proposalModel.findById(id).lean();
        expect(stored.status).toBe(ProposalStatus.FdpgCheck);
        expect(stored.finalCheckConfirmations).toBeUndefined();
      });
    });
  },
);
