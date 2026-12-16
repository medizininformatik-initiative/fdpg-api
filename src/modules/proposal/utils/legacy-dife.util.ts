import { BadRequestException } from '@nestjs/common';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';

/**
 * Legacy DIfE display (PHASE1-RULES decision 2): the built-in DIfE is retired. New applications cannot take it, and
 * the applications that hold it are read-only. Old and new DIfE are told apart by the field, never by the key: an old
 * application holds `DIFE` in `selectedDataSources`; the configured DIfE lives only in `configuredDataSources`.
 */
export const LEGACY_DIFE_NOT_OFFERED_MESSAGE =
  'The built-in DIfE data source is no longer offered. Choose the DIfE data source on page 1 instead.';

export const LEGACY_DIFE_READ_ONLY_MESSAGE =
  'This application uses the retired built-in DIfE data source and can no longer be changed or handed in.';

export const LEGACY_DIFE_NO_REGISTRATION_COPY_MESSAGE =
  'An application to the retired built-in DIfE data source cannot be copied as a registration.';

/**
 * The only roles that may still write an old DIfE application: the FDPG office, which keeps today's actions such as
 * reject and archive. Every other role is refused, so the lock holds for any role added later.
 */
const OFFICE_ROLES: readonly Role[] = [Role.FdpgMember, Role.DataSourceMember];

type WithDataSources = { selectedDataSources?: readonly string[]; platform?: string };

/** True for an old DIfE application: `DIFE` in `selectedDataSources`, mixed MII and DIfE ones included. */
export const holdsLegacyDife = (proposal: WithDataSources | null | undefined): boolean =>
  !!proposal?.selectedDataSources?.includes(PlatformIdentifier.LegacyDife);

/** True for an application to a configured data source, the configured DIfE included (FDPG-26). */
export const isConfiguredApplication = (proposal: { configuredDataSources?: readonly unknown[] } | null | undefined) =>
  (proposal?.configuredDataSources?.length ?? 0) > 0;

/**
 * Refuses the built-in DIfE in a new application, or in an application that does not hold it yet (400), whether
 * it is asked for in `selectedDataSources` or in `platform`. `stored` is the application before the change;
 * leave it out for a create.
 */
export const refuseNewLegacyDife = (requested: WithDataSources, stored?: WithDataSources): void => {
  const heldBefore = holdsLegacyDife(stored);
  const addsToList = holdsLegacyDife(requested) && !heldBefore;
  const setsPlatform =
    requested?.platform === PlatformIdentifier.LegacyDife &&
    stored?.platform !== PlatformIdentifier.LegacyDife &&
    !heldBefore;
  if (addsToList || setsPlatform) {
    throw new BadRequestException(LEGACY_DIFE_NOT_OFFERED_MESSAGE);
  }
};

/** Refuses a write to an old DIfE application from any role outside the FDPG office (400). */
export const refuseWriteToLegacyDife = (proposal: WithDataSources, user: Pick<IRequestUser, 'singleKnownRole'>) => {
  if (holdsLegacyDife(proposal) && !OFFICE_ROLES.includes(user.singleKnownRole)) {
    throw new BadRequestException(LEGACY_DIFE_READ_ONLY_MESSAGE);
  }
};
