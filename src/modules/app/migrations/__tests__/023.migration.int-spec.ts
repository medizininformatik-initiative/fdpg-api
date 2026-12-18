import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { Location, LocationSchema } from 'src/modules/location/schema/location.schema';
import { ProposalStatus } from 'src/modules/proposal/enums/proposal-status.enum';
import { DIFEProposalTypeOfUse, ProposalTypeOfUse } from 'src/modules/proposal/enums/proposal-type-of-use.enum';
import { getProposalSchemaFactory, Proposal, ProposalDocument } from 'src/modules/proposal/schema/proposal.schema';
import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { Migration023 } from '../023.migration';

const UPDATED_AT = new Date('2026-11-01T10:00:00.000Z');

describeWithMongo(
  'Migration023IT',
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
  ],
  (getContext) => {
    let context: MongoTestContext;
    let proposalModel: Model<ProposalDocument>;
    let migration: Migration023;

    const ids = {
      locationCheckMii: new Types.ObjectId(),
      contractingMiiAndDife: new Types.ObjectId(),
      contractingWithList: new Types.ObjectId(),
      contractingEmptyList: new Types.ObjectId(),
      draft: new Types.ObjectId(),
      expectDataDelivery: new Types.ObjectId(),
      locationCheckWithoutTypeOfUse: new Types.ObjectId(),
    };
    const existingList = [{ _id: new Types.ObjectId(), name: 'Set by FDPG', crossedOut: false }];
    const uacApprovals = [{ _id: new Types.ObjectId(), location: 'UKL', dataAmount: 5, isContractSigned: false }];

    const proposal = (_id: Types.ObjectId, status: ProposalStatus, extra: Record<string, unknown> = {}) => ({
      _id,
      projectAbbreviation: `MIG-${_id.toString()}`,
      status,
      selectedDataSources: [PlatformIdentifier.Mii],
      userProject: {
        typeOfUse: { usage: [ProposalTypeOfUse.Distributed, ProposalTypeOfUse.Biosample], difeUsage: [] },
      },
      uacApprovals,
      updatedAt: UPDATED_AT,
      ...extra,
    });

    const findRaw = (_id: Types.ObjectId) => proposalModel.collection.findOne({ _id });

    beforeEach(async () => {
      context = getContext();
      proposalModel = context.app.get<Model<ProposalDocument>>(getModelToken(Proposal.name));
      migration = new Migration023(proposalModel);

      await proposalModel.collection.insertMany([
        proposal(ids.locationCheckMii, ProposalStatus.LocationCheck),
        proposal(ids.contractingMiiAndDife, ProposalStatus.Contracting, {
          selectedDataSources: [PlatformIdentifier.LegacyDife, PlatformIdentifier.Mii],
          userProject: {
            typeOfUse: {
              usage: [ProposalTypeOfUse.Centralized],
              difeUsage: [DIFEProposalTypeOfUse.EXTERNAL_SR, DIFEProposalTypeOfUse.DATA_SHIELD],
            },
          },
        }),
        proposal(ids.contractingWithList, ProposalStatus.Contracting, { projectComponents: existingList }),
        proposal(ids.contractingEmptyList, ProposalStatus.Contracting, { projectComponents: [] }),
        proposal(ids.draft, ProposalStatus.Draft),
        proposal(ids.expectDataDelivery, ProposalStatus.ExpectDataDelivery),
        proposal(ids.locationCheckWithoutTypeOfUse, ProposalStatus.LocationCheck, {
          userProject: { typeOfUse: { usage: [], difeUsage: [] } },
        }),
      ]);
    });

    it('adds the list to proposals in LOCATION_CHECK and CONTRACTING that have none', async () => {
      await migration.up();

      const locationCheck = await findRaw(ids.locationCheckMii);
      expect(locationCheck.projectComponents.map(({ name, crossedOut }) => ({ name, crossedOut }))).toEqual([
        { name: 'Analyzes are distributed', crossedOut: false },
        { name: 'Biological samples are analysed', crossedOut: false },
      ]);

      const contracting = await findRaw(ids.contractingMiiAndDife);
      expect(contracting.projectComponents.map(({ name }) => name)).toEqual([
        'Data is brought together and analyzed centrally',
        'DataSHIELD',
        'External Server',
      ]);

      const emptyList = await findRaw(ids.contractingEmptyList);
      expect(emptyList.projectComponents.map(({ name }) => name)).toEqual([
        'Analyzes are distributed',
        'Biological samples are analysed',
      ]);

      const allIds = [locationCheck, contracting, emptyList].flatMap((doc) =>
        doc.projectComponents.map(({ _id }) => {
          expect(_id).toBeInstanceOf(Types.ObjectId);
          return _id.toString();
        }),
      );
      expect(new Set(allIds).size).toBe(allIds.length);

      for (const doc of [locationCheck, contracting, emptyList]) {
        expect(doc.uacApprovals.map(({ location, dataAmount }) => ({ location, dataAmount }))).toEqual([
          { location: 'UKL', dataAmount: 5 },
        ]);
        expect(doc.uacApprovals[0]).not.toHaveProperty('projectComponentIds');
        expect(doc.updatedAt).toEqual(UPDATED_AT);
      }
    });

    it('leaves every other proposal unchanged', async () => {
      const before = await Promise.all(
        [ids.contractingWithList, ids.draft, ids.expectDataDelivery, ids.locationCheckWithoutTypeOfUse].map(findRaw),
      );

      await migration.up();

      const after = await Promise.all(
        [ids.contractingWithList, ids.draft, ids.expectDataDelivery, ids.locationCheckWithoutTypeOfUse].map(findRaw),
      );
      expect(after).toEqual(before);
      expect(after[0].projectComponents).toEqual(existingList);
      expect(after[1]).not.toHaveProperty('projectComponents');
      expect(after[2]).not.toHaveProperty('projectComponents');
      expect(after[3]).not.toHaveProperty('projectComponents');
    });

    it('changes nothing when it runs a second time', async () => {
      await migration.up();
      const afterFirstRun = await proposalModel.collection.find({}).sort({ _id: 1 }).toArray();

      await migration.up();
      const afterSecondRun = await proposalModel.collection.find({}).sort({ _id: 1 }).toArray();

      expect(afterSecondRun).toEqual(afterFirstRun);
    });
  },
);
