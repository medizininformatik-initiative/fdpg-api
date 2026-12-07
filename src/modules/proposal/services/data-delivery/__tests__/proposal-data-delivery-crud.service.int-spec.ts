import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { Model, Types } from 'mongoose';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { plainToClass } from 'class-transformer';
import { Location, LocationSchema } from 'src/modules/location/schema/location.schema';
import { Proposal, getProposalSchemaFactory } from '../../../schema/proposal.schema';
import { ProposalCrudService } from '../../proposal-crud.service';
import { ProposalDataDeliveryCrudService } from '../proposal-data-delivery-crud.service';
import { ProposalDataDeliveryMappingService } from '../proposal-data-delivery-mapping.service';
import { ProposalStatus } from '../../../enums/proposal-status.enum';
import { ProposalValidation } from '../../../enums/porposal-validation.enum';
import { DeliveryAcceptance, SubDeliveryStatus } from '../../../enums/data-delivery.enum';
import { DeliveryInfoStatus } from '../../../enums/delivery-info-status.enum';
import { DataDeliveryGetDto, DataDeliveryUpdateDto } from '../../../dto/proposal/data-delivery/data-delivery.dto';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';

const mockProposalCrudService = {
  findDocument: jest.fn(),
};

describeWithMongo(
  'ProposalDataDeliveryCrudServiceIT',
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
    ProposalDataDeliveryCrudService,
    ProposalDataDeliveryMappingService,
    { provide: ProposalCrudService, useValue: mockProposalCrudService },
  ],
  (getContext) => {
    let context: MongoTestContext;
    let dataDeliveryCrudService: ProposalDataDeliveryCrudService;
    let proposalModel: Model<Proposal>;

    const fdpgUser = {
      userId: 'fdpg-user',
      roles: [Role.FdpgMember],
      singleKnownRole: Role.FdpgMember,
    } as IRequestUser;

    // Fixed dates in the past, so that a reset to "now" by a schema default is visible.
    const firstDeliveryId = new Types.ObjectId();
    const secondDeliveryId = new Types.ObjectId();
    const firstSubDeliveryIds = [new Types.ObjectId(), new Types.ObjectId()];
    const secondSubDeliveryIds = [new Types.ObjectId()];

    const storedFirstDelivery = {
      _id: firstDeliveryId,
      name: 'First delivery',
      deliveryDate: new Date('2026-06-01T00:00:00.000Z'),
      status: DeliveryInfoStatus.RESULTS_AVAILABLE,
      dms: 'DMS-1',
      manualEntry: false,
      resultUrl: 'https://dsf.example.org/results/first',
      fhirTaskId: 'fhir-task-first',
      fhirBusinessKey: 'business-key-first',
      forwardedOnDate: new Date('2026-02-01T08:00:00.000Z'),
      fetchedResultsOn: new Date('2026-03-01T08:00:00.000Z'),
      lastSynced: new Date('2026-03-02T08:00:00.000Z'),
      createdAt: new Date('2026-01-10T08:00:00.000Z'),
      subDeliveries: [
        {
          _id: firstSubDeliveryIds[0],
          location: 'LOC-A',
          status: SubDeliveryStatus.ACCEPTED,
          createdAt: new Date('2026-01-11T08:00:00.000Z'),
        },
        {
          _id: firstSubDeliveryIds[1],
          location: 'LOC-B',
          status: SubDeliveryStatus.DELIVERED,
          createdAt: new Date('2026-01-12T08:00:00.000Z'),
        },
      ],
    };

    const storedSecondDelivery = {
      _id: secondDeliveryId,
      name: 'Second delivery',
      deliveryDate: new Date('2026-07-01T00:00:00.000Z'),
      status: DeliveryInfoStatus.FETCHED_BY_RESEARCHER,
      dms: 'DMS-1',
      manualEntry: true,
      resultUrl: 'https://dsf.example.org/results/second',
      fhirTaskId: 'fhir-task-second',
      fhirBusinessKey: 'business-key-second',
      forwardedOnDate: new Date('2026-04-01T08:00:00.000Z'),
      fetchedResultsOn: new Date('2026-05-01T08:00:00.000Z'),
      lastSynced: new Date('2026-05-02T08:00:00.000Z'),
      createdAt: new Date('2026-03-10T08:00:00.000Z'),
      subDeliveries: [
        {
          _id: secondSubDeliveryIds[0],
          location: 'LOC-C',
          status: SubDeliveryStatus.ACCEPTED,
          createdAt: new Date('2026-03-11T08:00:00.000Z'),
        },
      ],
    };

    const storedDeliveries = [storedFirstDelivery, storedSecondDelivery];

    const serverOwnedFields = [
      'resultUrl',
      'fhirTaskId',
      'fhirBusinessKey',
      'forwardedOnDate',
      'fetchedResultsOn',
      'lastSynced',
      'createdAt',
    ] as const;

    const insertProposal = async (): Promise<string> => {
      const created = await proposalModel.create({
        projectAbbreviation: 'DELIVERY-MERGE',
        status: ProposalStatus.DataResearch,
        selectedDataSources: [PlatformIdentifier.Mii],
        ownerId: 'owner-1',
        ownerName: 'Owner',
        dataDelivery: {
          dataManagementSite: 'DMS-1',
          acceptance: DeliveryAcceptance.ACCEPTED,
          deliveryInfos: storedDeliveries,
          createdAt: new Date('2026-01-01T08:00:00.000Z'),
        },
      });

      return created._id.toString();
    };

    const loadDeliveries = async (proposalId: string) => {
      const proposal = await proposalModel.findById(proposalId).lean();
      return proposal.dataDelivery;
    };

    const expectServerOwnedFieldsUnchanged = async (proposalId: string) => {
      const dataDelivery = await loadDeliveries(proposalId);

      expect(dataDelivery.deliveryInfos.map(({ _id }) => _id.toString())).toEqual([
        firstDeliveryId.toString(),
        secondDeliveryId.toString(),
      ]);

      storedDeliveries.forEach((stored, index) => {
        const reloaded = dataDelivery.deliveryInfos[index];

        const pickServerOwned = (entry: object) =>
          Object.fromEntries(serverOwnedFields.map((field) => [field, entry[field]]));
        const pickSubDeliveries = (entry: { subDeliveries: object[] }) =>
          entry.subDeliveries.map(({ _id, location, status, createdAt }: Record<string, unknown>) => ({
            _id: String(_id),
            location,
            status,
            createdAt,
          }));

        expect(pickServerOwned(reloaded)).toEqual(pickServerOwned(stored));
        expect(pickSubDeliveries(reloaded)).toEqual(pickSubDeliveries(stored));
      });

      return dataDelivery;
    };

    beforeEach(async () => {
      context = getContext();

      dataDeliveryCrudService = context.app.get<ProposalDataDeliveryCrudService>(ProposalDataDeliveryCrudService);
      proposalModel = context.app.get<Model<Proposal>>(getModelToken(Proposal.name));
      const locationModel = context.app.get<Model<Location>>(getModelToken(Location.name));

      // The proposal schema checks that every referenced location exists.
      await locationModel.insertMany(
        ['DMS-1', 'DMS-2', 'LOC-A', 'LOC-B', 'LOC-C'].map((id) => ({
          _id: id,
          externalCode: id,
          display: id,
          consortium: 'consortium',
          dataIntegrationCenter: id.startsWith('LOC'),
          dataManagementCenter: id.startsWith('DMS'),
          deprecated: false,
        })),
      );

      jest.clearAllMocks();
      mockProposalCrudService.findDocument.mockImplementation((id: string, _user, projection) =>
        proposalModel.findById(id, projection),
      );
    });

    it('should keep the server-owned delivery fields when FDPG requests a new data management site', async () => {
      const proposalId = await insertProposal();

      // The body the web app sends: its copy of the GET response, with a new site and acceptance PENDING.
      const storedDataDelivery = await loadDeliveries(proposalId);
      const getResponse = JSON.parse(
        JSON.stringify(
          plainToClass(DataDeliveryGetDto, storedDataDelivery, {
            strategy: 'excludeAll',
            groups: [ProposalValidation.IsOutput],
          }),
        ),
      );
      expect(getResponse.deliveryInfos[0]._id).toBe(firstDeliveryId.toString());

      const body = {
        ...getResponse,
        deliveryInfos: [...getResponse.deliveryInfos],
        dataManagementSite: 'DMS-2',
        acceptance: DeliveryAcceptance.PENDING,
      } as DataDeliveryUpdateDto;

      await dataDeliveryCrudService.updateDataDelivery(proposalId, body, fdpgUser);

      const dataDelivery = await expectServerOwnedFieldsUnchanged(proposalId);
      expect(dataDelivery.dataManagementSite).toBe('DMS-2');
      expect(dataDelivery.acceptance).toBe(DeliveryAcceptance.PENDING);
      expect(dataDelivery.createdAt).toEqual(new Date('2026-01-01T08:00:00.000Z'));
    });

    it('should keep the server-owned delivery fields when the data management site accepts', async () => {
      const proposalId = await insertProposal();

      // Built exactly as ProposalDataDeliveryService.setDmsVote does it.
      const proposalDoc = await proposalModel.findById(proposalId);
      const updateDto = plainToClass(DataDeliveryUpdateDto, proposalDoc.dataDelivery, {
        strategy: 'excludeAll',
        groups: [ProposalValidation.IsOutput],
      });

      await dataDeliveryCrudService.updateDataDelivery(
        proposalId,
        { ...updateDto, acceptance: DeliveryAcceptance.ACCEPTED },
        fdpgUser,
      );

      const dataDelivery = await expectServerOwnedFieldsUnchanged(proposalId);
      expect(dataDelivery.dataManagementSite).toBe('DMS-1');
      expect(dataDelivery.acceptance).toBe(DeliveryAcceptance.ACCEPTED);
    });

    it('should keep the stored deliveries when the request sends no delivery list', async () => {
      const proposalId = await insertProposal();

      await dataDeliveryCrudService.updateDataDelivery(
        proposalId,
        { dataManagementSite: 'DMS-1', acceptance: DeliveryAcceptance.ACCEPTED, deliveryInfos: null },
        fdpgUser,
      );

      await expectServerOwnedFieldsUnchanged(proposalId);
    });

    it('should take the editable fields from the request and keep the deliveries it leaves out', async () => {
      const proposalId = await insertProposal();

      await dataDeliveryCrudService.updateDataDelivery(
        proposalId,
        {
          dataManagementSite: 'DMS-1',
          acceptance: DeliveryAcceptance.ACCEPTED,
          deliveryInfos: [
            {
              _id: secondDeliveryId.toString(),
              name: 'Renamed',
              deliveryDate: new Date('2026-08-01T00:00:00.000Z'),
              status: DeliveryInfoStatus.CANCELED,
              dms: 'DMS-1',
              manualEntry: true,
              subDeliveries: [
                {
                  _id: secondSubDeliveryIds[0].toString(),
                  location: 'LOC-C',
                  status: SubDeliveryStatus.CANCELED,
                },
              ],
            },
          ],
        },
        fdpgUser,
      );

      const dataDelivery = await loadDeliveries(proposalId);
      expect(dataDelivery.deliveryInfos.map(({ _id }) => _id.toString())).toEqual([
        secondDeliveryId.toString(),
        firstDeliveryId.toString(),
      ]);

      const [reloaded, keptFirst] = dataDelivery.deliveryInfos;
      expect(reloaded.name).toBe('Renamed');
      expect(reloaded.status).toBe(DeliveryInfoStatus.CANCELED);
      expect(reloaded.subDeliveries[0].status).toBe(SubDeliveryStatus.CANCELED);
      expect(reloaded.subDeliveries[0].createdAt).toEqual(storedSecondDelivery.subDeliveries[0].createdAt);
      expect(reloaded.fhirTaskId).toBe('fhir-task-second');
      expect(reloaded.createdAt).toEqual(storedSecondDelivery.createdAt);

      // The delivery the request left out is stored exactly as before.
      expect(keptFirst.name).toBe(storedFirstDelivery.name);
      expect(keptFirst.status).toBe(storedFirstDelivery.status);
      expect(keptFirst.resultUrl).toBe(storedFirstDelivery.resultUrl);
      expect(keptFirst.fhirTaskId).toBe(storedFirstDelivery.fhirTaskId);
      expect(keptFirst.createdAt).toEqual(storedFirstDelivery.createdAt);
      expect(keptFirst.subDeliveries.map(({ _id, status }) => [_id.toString(), status])).toEqual(
        storedFirstDelivery.subDeliveries.map(({ _id, status }) => [_id.toString(), status]),
      );
    });

    it('should keep a delivery entered after the page was loaded when FDPG requests a new data management site', async () => {
      const proposalId = await insertProposal();
      const enteredLaterId = new Types.ObjectId();
      await proposalModel.updateOne(
        { _id: proposalId },
        {
          $push: {
            'dataDelivery.deliveryInfos': {
              _id: enteredLaterId,
              name: 'Entered by the data management site',
              deliveryDate: new Date('2026-09-01T00:00:00.000Z'),
              status: DeliveryInfoStatus.FETCHED_BY_RESEARCHER,
              dms: 'DMS-1',
              manualEntry: true,
              createdAt: new Date('2026-09-01T08:00:00.000Z'),
              subDeliveries: [{ location: 'LOC-A', status: SubDeliveryStatus.ACCEPTED }],
            },
          },
        },
      );

      // The page was loaded before that entry: the request carries only the two earlier deliveries.
      await dataDeliveryCrudService.updateDataDelivery(
        proposalId,
        {
          dataManagementSite: 'DMS-2',
          acceptance: DeliveryAcceptance.PENDING,
          deliveryInfos: storedDeliveries.map((delivery) => ({
            ...delivery,
            _id: delivery._id.toString(),
            subDeliveries: delivery.subDeliveries.map((sub) => ({ ...sub, _id: sub._id.toString() })),
          })) as unknown as DataDeliveryUpdateDto['deliveryInfos'],
        },
        fdpgUser,
      );

      const dataDelivery = await loadDeliveries(proposalId);
      expect(dataDelivery.dataManagementSite).toBe('DMS-2');
      expect(dataDelivery.acceptance).toBe(DeliveryAcceptance.PENDING);
      expect(dataDelivery.deliveryInfos.map(({ _id }) => _id.toString())).toEqual([
        firstDeliveryId.toString(),
        secondDeliveryId.toString(),
        enteredLaterId.toString(),
      ]);
      expect(dataDelivery.deliveryInfos[2].name).toBe('Entered by the data management site');
      expect(dataDelivery.deliveryInfos[2].subDeliveries).toHaveLength(1);
    });

    describe('createDataDelivery', () => {
      const insertFinishedProposal = async (
        statusBeforeFinish?: ProposalStatus,
        status: ProposalStatus = ProposalStatus.FinishedProject,
      ): Promise<string> => {
        const created = await proposalModel.create({
          projectAbbreviation: `DELIVERY-CREATE-${status}-${statusBeforeFinish ?? 'NONE'}`,
          status,
          statusBeforeFinish,
          selectedDataSources: [PlatformIdentifier.Mii],
          ownerId: 'owner-1',
          ownerName: 'Owner',
        });

        return created._id.toString();
      };

      it('should refuse a project finished from CONTRACTING and store nothing', async () => {
        const proposalId = await insertFinishedProposal(ProposalStatus.Contracting);

        await expect(
          dataDeliveryCrudService.createDataDelivery(proposalId, 'DMS-1', DeliveryAcceptance.PENDING, fdpgUser),
        ).rejects.toThrow('A project finished before data delivery cannot get a data delivery.');

        const reloaded = await proposalModel.findById(proposalId).lean();
        // The schema stores null for a proposal without a data delivery.
        expect(reloaded.dataDelivery).toBeNull();
      });

      it('should refuse a project in CONTRACTING and store nothing', async () => {
        const proposalId = await insertFinishedProposal(undefined, ProposalStatus.Contracting);

        await expect(
          dataDeliveryCrudService.createDataDelivery(proposalId, 'DMS-1', DeliveryAcceptance.PENDING, fdpgUser),
        ).rejects.toThrow('A project in status CONTRACTING cannot get a data delivery.');

        const reloaded = await proposalModel.findById(proposalId).lean();
        expect(reloaded.dataDelivery).toBeNull();
      });

      it.each([ProposalStatus.ExpectDataDelivery, undefined])(
        'should create the data delivery for a project finished from %p',
        async (statusBeforeFinish) => {
          const proposalId = await insertFinishedProposal(statusBeforeFinish);

          await dataDeliveryCrudService.createDataDelivery(proposalId, 'DMS-1', DeliveryAcceptance.PENDING, fdpgUser);

          const reloaded = await proposalModel.findById(proposalId).lean();
          expect(reloaded.dataDelivery.dataManagementSite).toBe('DMS-1');
          expect(reloaded.dataDelivery.acceptance).toBe(DeliveryAcceptance.PENDING);
          expect(reloaded.statusBeforeFinish).toBe(statusBeforeFinish);
        },
      );

      // An API version without statusBeforeFinish returns a finished project to DATA_RESEARCH and keeps the value.
      it('should create the data delivery in DATA_RESEARCH although a stale value says finished from CONTRACTING', async () => {
        const proposalId = await insertFinishedProposal(ProposalStatus.Contracting, ProposalStatus.DataResearch);

        await dataDeliveryCrudService.createDataDelivery(proposalId, 'DMS-1', DeliveryAcceptance.PENDING, fdpgUser);

        const reloaded = await proposalModel.findById(proposalId).lean();
        expect(reloaded.dataDelivery.dataManagementSite).toBe('DMS-1');
      });
    });
  },
);
