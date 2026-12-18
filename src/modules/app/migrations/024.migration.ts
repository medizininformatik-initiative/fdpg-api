import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IDbMigration } from '../types/db-migration.interface';
import { PROJECT_ABBREVIATION_INDEX, Proposal, ProposalDocument } from '../../proposal/schema/proposal.schema';

/** Today's unique index on the project abbreviation, made by `@Prop({ unique: true })`. */
export const OLD_PROJECT_ABBREVIATION_INDEX = 'projectAbbreviation_1';

/**
 * FDPG-7: an application to a configured data source may leave the project abbreviation empty. Today's unique index
 * counts every application without one as the same value, so the second such application would be refused. This
 * migration drops it and makes the index that covers set abbreviations only. MII applications all have one, so
 * uniqueness among them does not change.
 */
@Injectable()
export class Migration024 implements IDbMigration {
  constructor(@InjectModel(Proposal.name) private proposalModel: Model<ProposalDocument>) {}

  async up(): Promise<void> {
    console.log('Starting migration 024: Project abbreviation unique only where set');
    try {
      const collection = this.proposalModel.collection;
      const indexes = await collection.indexes();
      if (indexes.some((index) => index.name === OLD_PROJECT_ABBREVIATION_INDEX)) {
        await collection.dropIndex(OLD_PROJECT_ABBREVIATION_INDEX);
        console.log(`Migration 024: Dropped index ${OLD_PROJECT_ABBREVIATION_INDEX}`);
      }
      // Mongoose may have made it already at start-up; the same keys and options make this a no-op then.
      await collection.createIndex({ ...PROJECT_ABBREVIATION_INDEX.keys }, { ...PROJECT_ABBREVIATION_INDEX.options });
      console.log(`Migration 024: Index ${PROJECT_ABBREVIATION_INDEX.options.name} is in place`);
    } catch (error) {
      console.error('Error in migration 024:', error);
      throw error;
    }
  }

  async down(): Promise<void> {
    // Not undone: today's index would refuse the applications that have no abbreviation. The previous version reads
    // the data either way.
  }
}
