import { BadRequestException } from '@nestjs/common';
import { FinalCheckErrorCode } from 'src/modules/guide/enum/guide.enum';
import { IConfirmedFinalCheck } from 'src/modules/guide/guide.service';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { ProposalType } from '../enums/proposal-type.enum';
import { Proposal } from '../schema/proposal.schema';
import { isConfiguredApplication } from './legacy-dife.util';

/**
 * A hand-in: the researcher sends a draft, or an application in rework, to the FDPG office. `oldStatus` is empty for
 * an application created and handed in with one call.
 */
export const isHandIn = (oldStatus: ProposalStatus | null | undefined, newStatus: ProposalStatus): boolean =>
  newStatus === ProposalStatus.FdpgCheck &&
  (!oldStatus || oldStatus === ProposalStatus.Draft || oldStatus === ProposalStatus.Rework);

type ApplicationVersions = ReadonlyArray<
  { configuredDataSources?: readonly unknown[]; type?: ProposalType } | null | undefined
>;

/**
 * The hand-in of an application to a configured data source. `versions` are the application before and after the
 * change; either one holding a configured data source is enough, so dropping the data source in the same call does
 * not get round the final check. A registering form is registered as today: it takes no configured data source in
 * delivery A (FDPG-26) and has no final check.
 */
export const isConfiguredHandIn = (
  versions: ApplicationVersions,
  oldStatus: ProposalStatus | null | undefined,
  newStatus: ProposalStatus,
): boolean =>
  isHandIn(oldStatus, newStatus) &&
  !versions.some((version) => version?.type === ProposalType.RegisteringForm) &&
  versions.some(isConfiguredApplication);

/**
 * An application to a configured data source is handed in on page 9 only: `PUT /proposals/:id` with the content and
 * the ticked statements (FDPG-6), so the content is checked as for any hand-in. Creating an application that is handed
 * in at once and the status route (which does not check the content) refuse it (400). MII and old DIfE applications
 * are handed in as today.
 */
export const refuseConfiguredHandInOutsidePageNine = (
  versions: ApplicationVersions,
  oldStatus: ProposalStatus | null | undefined,
  newStatus: ProposalStatus,
): void => {
  if (isConfiguredHandIn(versions, oldStatus, newStatus)) {
    throw new BadRequestException({
      code: FinalCheckErrorCode.HandInOnPageNine,
      message: 'Save the application first and hand it in on page 9, with the final-check statements.',
    });
  }
};

/**
 * Stores the statements confirmed at this hand-in with the application version the hand-in created. Call it after
 * the status effects, which raise the version. Nothing is stored while there were no statements to confirm.
 */
export const addFinalCheckConfirmation = (
  proposal: Proposal,
  confirmed: IConfirmedFinalCheck | undefined,
  user: Pick<IRequestUser, 'userId'>,
): void => {
  if (!confirmed) {
    return;
  }
  proposal.finalCheckConfirmations = [
    ...(proposal.finalCheckConfirmations ?? []),
    {
      proposalVersion: { mayor: proposal.version.mayor, minor: proposal.version.minor },
      ...(confirmed.guideVersion !== undefined ? { guideVersion: confirmed.guideVersion } : {}),
      statements: confirmed.statements,
      // FDPG-6: the statements of each chosen data source, from the form version the application holds.
      ...(confirmed.dataSources?.length ? { dataSources: confirmed.dataSources } : {}),
      confirmedAt: new Date(),
      confirmedBy: user.userId,
    },
  ];
};
