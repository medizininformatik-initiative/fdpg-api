import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { TermsConfig, TermsConfigDocument } from '../admin/schema/terms/terms-config.schema';
import { AppDbIdentifier } from './enums/app-db-identifier.enum';
import {
  Migration000,
  Migration007,
  Migration008,
  Migration009,
  Migration010,
  Migration011,
  Migration012,
  Migration013,
  Migration014,
  Migration015,
  Migration016,
  Migration017,
  Migration018,
  Migration019,
  Migration020,
  Migration021,
  Migration023,
  Migration024,
} from './migrations';
import { Migration, MigrationDocument } from './schema/migration.schema';
import { IDbMigration } from './types/db-migration.interface';
import { DataPrivacyConfig, DataPrivacyConfigDocument } from '../admin/schema/data-privacy/data-privacy-config.schema';
import { Proposal, ProposalDocument } from '../proposal/schema/proposal.schema';
import { ProposalForm } from '../proposal-form/schema/proposal-form.schema';
import { ProposalFormService } from '../proposal-form/proposal-form.service';
import { Location, LocationDocument } from '../location/schema/location.schema';
import { Comment, CommentDocument } from '../comment/schema/comment.schema';
import { Migration022 } from './migrations/022.migration';

@Injectable()
export class MigrationService implements OnModuleInit {
  private readonly migrations: Record<number, IDbMigration>;

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Migration.name)
    private migrationModel: Model<MigrationDocument>,
    @InjectModel(TermsConfig.name)
    private termsConfigModel: Model<TermsConfigDocument>,
    @InjectModel(DataPrivacyConfig.name)
    private dataPrivacyConfigModel: Model<DataPrivacyConfigDocument>,
    @InjectModel(Proposal.name)
    private proposalModel: Model<ProposalDocument>,
    @InjectModel(ProposalForm.name)
    private proposalFormModel: Model<ProposalForm>,
    private proposalFormService: ProposalFormService,
    @InjectModel(Location.name)
    private locationModel: Model<LocationDocument>,
    @InjectModel(Comment.name)
    private commentModel: Model<CommentDocument>,
  ) {
    this.migrations = {
      0: new Migration000(this.migrationModel, this.termsConfigModel, this.dataPrivacyConfigModel),
      1: this.dummyMigration,
      2: this.dummyMigration,
      3: this.dummyMigration,
      4: this.dummyMigration,
      5: this.dummyMigration,
      6: this.dummyMigration,
      7: new Migration007(this.proposalModel),
      8: new Migration008(this.proposalModel, this.proposalFormModel, this.proposalFormService),
      9: new Migration009(this.dataPrivacyConfigModel),
      10: new Migration010(this.proposalModel),
      11: new Migration011(this.proposalModel),
      12: new Migration012(this.proposalModel),
      13: new Migration013(this.proposalModel),
      14: new Migration014(this.proposalModel),
      15: new Migration015(this.proposalModel),
      16: new Migration016(this.proposalModel),
      17: new Migration017(this.proposalModel),
      18: new Migration018(this.dataPrivacyConfigModel),
      19: new Migration019(this.locationModel),
      20: new Migration020(this.proposalModel, this.commentModel),
      21: new Migration021(this.proposalModel),
      22: new Migration022(this.proposalFormService),
      23: new Migration023(this.proposalModel),
      24: new Migration024(this.proposalModel),
    };
  }

  private readonly logger = new Logger(MigrationService.name);

  private readonly desiredDbVersion = 24;

  // Migration downgrades are not supported while downgrading the software version. So it's disabled by default.
  private readonly preventDowngrade = true;

  private readonly dummyMigration: IDbMigration = { up: async () => {}, down: async () => {} };

  private async runMigration(currentVersion?: number) {
    if (currentVersion === undefined) {
      await this.migrations[0].up();
      // Check for next migration
      await this.onModuleInit();
    } else if (currentVersion < this.desiredDbVersion) {
      await this.upgrade(currentVersion);
      // Check for next migration
      await this.onModuleInit();
    }
  }

  private async upgrade(currentVersion: number) {
    const session = await this.connection.startSession();
    session.startTransaction();

    const migration = await this.migrationModel.findOne({ id: AppDbIdentifier.Migration });

    const newVersion = currentVersion + 1;
    this.logger.log(`Upgrading DB to Version: ${newVersion}`);

    try {
      if (this.migrations[newVersion]) {
        await this.migrations[newVersion].up(newVersion);
        migration.updatedAt = new Date();
        migration.dbVersion = newVersion;
        await migration.save();
      } else {
        const countOfMigrations = Object.keys(this.migrations).length;
        throw new Error(
          `Could not find migration file to upgrade for new version ${newVersion}. Count of migrations: ${countOfMigrations}`,
        );
      }
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

  async onModuleInit() {
    try {
      this.logger.log('Checking DB Migrations...');
      const migration = await this.migrationModel.findOne({ id: AppDbIdentifier.Migration });
      this.logger.log(`Desired DB Version: ${this.desiredDbVersion}`);
      this.logger.log(`Current DB Version: ${migration?.dbVersion}`);

      if (migration?.dbVersion !== this.desiredDbVersion) {
        await this.runMigration(migration?.dbVersion);
      } else {
        this.logger.log('No DB Migration needed');
        this.logger.log(`Last DB Migration at: ${migration?.updatedAt}`);
      }
    } catch (error) {
      this.logger.log(error);
      throw error;
    }
  }
}
