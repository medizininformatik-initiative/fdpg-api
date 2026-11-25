import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { IDbMigration } from '../types/db-migration.interface';
import { Proposal, ProposalDocument } from '../../proposal/schema/proposal.schema';
import { ProposalStatus } from '../../proposal/enums/proposal-status.enum';
import { buildInitialProjectComponentNames } from '../../proposal/utils/project-components.util';

@Injectable()
export class Migration023 implements IDbMigration {
  constructor(@InjectModel(Proposal.name) private proposalModel: Model<ProposalDocument>) {}

  async up(): Promise<void> {
    console.log('Starting migration 023: Add project components to proposals in location check or contracting');
    try {
      const withoutList = {
        status: { $in: [ProposalStatus.LocationCheck, ProposalStatus.Contracting] },
        $or: [{ projectComponents: { $exists: false } }, { projectComponents: { $size: 0 } }],
      };
      const proposals = await this.proposalModel.collection
        .find<Pick<Proposal, 'selectedDataSources' | 'userProject'> & { _id: Types.ObjectId }>(withoutList, {
          projection: { status: 1, selectedDataSources: 1, 'userProject.typeOfUse': 1 },
        })
        .toArray();

      let updated = 0;
      for (const proposal of proposals) {
        const names = buildInitialProjectComponentNames(proposal);
        if (names.length === 0) {
          continue;
        }
        // collection.updateOne skips the location pre-save hook and leaves updatedAt alone. Repeating the
        // filter makes a second run, or a run after FDPG created a list, change nothing.
        const result = await this.proposalModel.collection.updateOne(
          { _id: proposal._id, ...withoutList },
          {
            $set: {
              projectComponents: names.map((name) => ({ _id: new Types.ObjectId(), name, crossedOut: false })),
            },
          },
        );
        updated += result.modifiedCount ?? 0;
      }
      console.log(`Migration 023: Added project components to ${updated} proposals`);
    } catch (error) {
      console.error('Error in migration 023:', error);
      throw error;
    }
  }

  async down(): Promise<void> {
    // Adds data only. The previous version ignores the field.
  }
}
