import { BadRequestException } from '@nestjs/common';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { Proposal } from '../schema/proposal.schema';
import { LOCATION_DATA_DELIVERY_STATUSES } from './data-delivery-for-location.util';

const FINISHED_STATUSES: readonly ProposalStatus[] = [
  ProposalStatus.FinishedProject,
  ProposalStatus.ReadyToArchive,
  ProposalStatus.Archived,
];

// A project gets a data delivery, and deliveries, only in the statuses in which the delivery section is shown:
// EXPECT_DATA_DELIVERY and the statuses after it. A project finished from CONTRACTING is in one of them but never
// reached data delivery. statusBeforeFinish is only read in the finished statuses: an API version without the field
// can leave a stale value in any other status.
export const validateDataDeliveryAllowed = (proposal: Pick<Proposal, 'status' | 'statusBeforeFinish'>): void => {
  if (!LOCATION_DATA_DELIVERY_STATUSES.includes(proposal.status)) {
    throw new BadRequestException(`A project in status ${proposal.status} cannot get a data delivery.`);
  }

  if (FINISHED_STATUSES.includes(proposal.status) && proposal.statusBeforeFinish === ProposalStatus.Contracting) {
    throw new BadRequestException('A project finished before data delivery cannot get a data delivery.');
  }
};
