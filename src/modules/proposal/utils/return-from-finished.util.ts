import { HistoryEventType } from '../enums/history-event.enum';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { Proposal } from '../schema/proposal.schema';

// Projects finished before the origin was stored carry none. They return to DATA_RESEARCH, as before.
export const getStatusBeforeFinish = (proposal: Pick<Proposal, 'statusBeforeFinish'>): ProposalStatus =>
  proposal.statusBeforeFinish ?? ProposalStatus.DataResearch;

// The moves back from FINISHED_PROJECT that must not run the entry effects of the target status.
// DATA_RESEARCH is not one of them: its entry effects restore what finishing removed.
export const isReturnFromFinished = (oldStatus: ProposalStatus, newStatus: ProposalStatus): boolean =>
  oldStatus === ProposalStatus.FinishedProject &&
  (newStatus === ProposalStatus.Contracting || newStatus === ProposalStatus.ExpectDataDelivery);

export const hasBeenInDataResearch = (proposal: Pick<Proposal, 'history'>): boolean =>
  (proposal.history ?? []).some((event) => event.type === HistoryEventType.ProposalDataResearch);
