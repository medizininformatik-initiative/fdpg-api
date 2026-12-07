import { ProposalType } from '../proposal/enums/proposal-type.enum';
import { Proposal } from '../proposal/schema/proposal.schema';

// Registrations copied from a proposal with "Register Project" send no e-mail
// (TMF decision Q10). Registrations from the form and all proposals do.
export const isEmailSuppressed = (proposal: Pick<Proposal, 'type' | 'registerInfo'> | null | undefined): boolean =>
  proposal?.type === ProposalType.RegisteringForm && proposal.registerInfo?.isInternalRegistration === true;
