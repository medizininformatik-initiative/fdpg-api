import { Proposal } from '../schema/proposal.schema';
import { isConfiguredApplication } from './legacy-dife.util';

/**
 * The version a hand-in gives the application (FDPG-6, TMF comment 247, row F).
 *
 * - An application to a configured data source gets 0.1 at its first hand-in. A later hand-in raises the minor
 *   number, which the save of the hand-in has already done, so the version keeps rising: 0.1, then for example 0.4.
 *   Version 1.0 at the first committee hand-in comes with FDPG-25 (delivery B).
 * - MII and old DIfE applications keep today's numbering: each hand-in raises the major number and resets the minor
 *   number (1.0, 2.0, ...). So does a configured application handed in under that numbering before this change.
 *
 * Call it before `submittedAt` is set for this hand-in.
 */
export const setHandInVersion = (proposal: Pick<Proposal, 'version' | 'submittedAt' | 'configuredDataSources'>) => {
  if (isConfiguredApplication(proposal) && (proposal.version.mayor ?? 0) === 0) {
    if (!proposal.submittedAt) {
      proposal.version.minor = 1;
    }
    return;
  }
  proposal.version.mayor++;
  proposal.version.minor = 0;
};
