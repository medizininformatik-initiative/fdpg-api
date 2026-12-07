import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { ProposalType } from '../enums/proposal-type.enum';
import { Proposal } from '../schema/proposal.schema';
import { ParticipantRoleType } from '../enums/participant-role-type.enum';
import { getStatusBeforeFinish } from './return-from-finished.util';
import { isSameEmail } from 'src/shared/utils/email.util';

const isOwner = (user: IRequestUser, proposal: Proposal) =>
  user.singleKnownRole === Role.Researcher && user.userId === proposal.ownerId;

const isFdpg = (user: IRequestUser) =>
  user.singleKnownRole === Role.FdpgMember || user.singleKnownRole === Role.DataSourceMember;

const canSubmitRegisterForm = (user: IRequestUser, proposal: Proposal) =>
  proposal.type === ProposalType.RegisteringForm &&
  ((user.roles.includes(Role.RegisteringMember) && user.userId === proposal.ownerId) || isFdpg(user));

const isEditor = (user: IRequestUser, proposal: Proposal) =>
  user.singleKnownRole === Role.Researcher &&
  ((proposal.participants || []).some(
    (participant) =>
      isSameEmail(participant.researcher.email, user.email) &&
      [ParticipantRoleType.Researcher, ParticipantRoleType.ResponsibleScientist].includes(
        participant.participantRole.role,
      ),
  ) ||
    isSameEmail(proposal.projectResponsible?.researcher?.email, user.email));

const isResearcherOrFdpg = (user: IRequestUser, proposal: Proposal) =>
  isOwner(user, proposal) || isEditor(user, proposal) || isFdpg(user);

export const validateStatusChange = (
  toBeUpdated: Proposal,
  newStatus: ProposalStatus,
  user: IRequestUser,
  forceThrow = false,
) => {
  /** map[oldStatus][newStatus] */
  const map = {
    [ProposalStatus.Archived]: {},
    [ProposalStatus.Draft]: {
      [ProposalStatus.FdpgCheck]: () =>
        isOwner(user, toBeUpdated) || isEditor(user, toBeUpdated) || canSubmitRegisterForm(user, toBeUpdated),
    },
    [ProposalStatus.Rejected]: {
      [ProposalStatus.Archived]: () => isResearcherOrFdpg(user, toBeUpdated),
    },
    [ProposalStatus.Rework]: {
      [ProposalStatus.FdpgCheck]: () =>
        isOwner(user, toBeUpdated) || isEditor(user, toBeUpdated) || canSubmitRegisterForm(user, toBeUpdated),
      [ProposalStatus.Rejected]: () => isFdpg(user),
    },
    [ProposalStatus.FdpgCheck]: {
      [ProposalStatus.Rework]: () => isFdpg(user),
      [ProposalStatus.Rejected]: () => isFdpg(user),
      [ProposalStatus.LocationCheck]: () => isFdpg(user),
      // Only allow ReadyToPublish for register proposals (deprecated - keeping for backwards compatibility)
      [ProposalStatus.ReadyToPublish]: () => isFdpg(user) && toBeUpdated.type === ProposalType.RegisteringForm,
      // Allow direct approval to Published for registering forms (auto-sync)
      [ProposalStatus.Published]: () => isFdpg(user) && toBeUpdated.type === ProposalType.RegisteringForm,
    },
    [ProposalStatus.LocationCheck]: {
      // Contracting is supposed to be started by uploading the contract draft
      [ProposalStatus.Contracting]: () => !forceThrow,
      [ProposalStatus.Rejected]: () => isFdpg(user),
    },
    [ProposalStatus.Contracting]: {
      [ProposalStatus.ExpectDataDelivery]: () => isFdpg(user),
      [ProposalStatus.Rejected]: () => isOwner(user, toBeUpdated) || isEditor(user, toBeUpdated),
      [ProposalStatus.FinishedProject]: () => isFdpg(user),
    },
    [ProposalStatus.ExpectDataDelivery]: {
      [ProposalStatus.DataResearch]: () => isFdpg(user),
      [ProposalStatus.FinishedProject]: () => isFdpg(user),
    },
    [ProposalStatus.DataResearch]: {
      [ProposalStatus.ExpectDataDelivery]: () => isResearcherOrFdpg(user, toBeUpdated),
      [ProposalStatus.FinishedProject]: () => isResearcherOrFdpg(user, toBeUpdated),
    },
    [ProposalStatus.DataCorrupt]: {
      [ProposalStatus.ExpectDataDelivery]: () => isFdpg(user),
      [ProposalStatus.DataResearch]: () => isFdpg(user),
    },
    // "Decline to finish Project" returns only to the status the project was finished from.
    // The return to CONTRACTING goes through the status route only: initContracting passes forceThrow
    // for every status but LOCATION_CHECK, and must not become a second way back from FINISHED_PROJECT.
    [ProposalStatus.FinishedProject]: {
      [ProposalStatus.Contracting]: () =>
        !forceThrow && isFdpg(user) && getStatusBeforeFinish(toBeUpdated) === ProposalStatus.Contracting,
      [ProposalStatus.ExpectDataDelivery]: () =>
        isFdpg(user) && getStatusBeforeFinish(toBeUpdated) === ProposalStatus.ExpectDataDelivery,
      [ProposalStatus.DataResearch]: () =>
        isFdpg(user) && getStatusBeforeFinish(toBeUpdated) === ProposalStatus.DataResearch,
      [ProposalStatus.ReadyToArchive]: () => isFdpg(user),
    },
    [ProposalStatus.ReadyToArchive]: {
      [ProposalStatus.Archived]: () => isResearcherOrFdpg(user, toBeUpdated),
    },
    [ProposalStatus.ReadyToPublish]: {
      [ProposalStatus.Published]: () => !forceThrow, // API to Web Page (automated)
    },
    [ProposalStatus.Published]: {},
  };

  const canSwitch: boolean = map[toBeUpdated.status][newStatus] ? map[toBeUpdated.status][newStatus]() : false;

  if (!canSwitch) {
    throwValidationException(toBeUpdated.status, newStatus);
  }
};

const throwValidationException = (oldStatus: ProposalStatus, newStatus: ProposalStatus) => {
  const property = 'status';
  const errorInfo = new ValidationErrorInfo({
    constraint: 'switchStatus',
    message: `Status is not switchable: "Status ${oldStatus}" can not be changed to ${newStatus}`,
    property,
    code: BadRequestError.ProposalStatusNotSwitchable,
  });
  throw new ValidationException([errorInfo]);
};
