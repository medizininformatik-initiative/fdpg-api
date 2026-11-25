import { ProposalStatus } from '../enums/proposal-status.enum';
import { PublishedProposalStatus } from '../enums/published-proposal.enum';

// A map rather than more enum members: READY_TO_ARCHIVE and ARCHIVED share the FINISHED_PROJECT text.
const WEBSITE_PROJECT_STATE: Partial<Record<ProposalStatus, PublishedProposalStatus>> = {
  [ProposalStatus.ExpectDataDelivery]: PublishedProposalStatus.EXPECT_DATA_DELIVERY,
  [ProposalStatus.DataResearch]: PublishedProposalStatus.DATA_RESEARCH,
  [ProposalStatus.FinishedProject]: PublishedProposalStatus.FINISHED_PROJECT,
  [ProposalStatus.ReadyToArchive]: PublishedProposalStatus.FINISHED_PROJECT,
  [ProposalStatus.Archived]: PublishedProposalStatus.FINISHED_PROJECT,
};

// Every other status, and none, shows "Projekt veröffentlicht", as before.
export const getPublishedProposalStatus = (status?: ProposalStatus): PublishedProposalStatus =>
  (status && WEBSITE_PROJECT_STATE[status]) ?? PublishedProposalStatus.PUBLISHED;
