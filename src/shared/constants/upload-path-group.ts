import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ApplicationUpload, ConfigUpload, UploadPurpose } from '../enums/upload-purpose.enum';
import { UploadPathGroup } from '../enums/upload-path-group.enum';

/**
 * The outage group of every upload purpose. Exhaustive on purpose: a purpose added later fails to
 * compile until its group is chosen, instead of inheriting a default nobody decided.
 *
 * The proposal uploads listed here fail open because MII already relies on them and an outage must
 * not take those paths away. That is a fact about these purposes, not a property of proposal
 * uploads in general: the group is chosen deliberately for each purpose, and a proposal upload
 * added later does not earn the fail-open treatment merely by being one. The alert banner logo and
 * the data dictionary configure the platform rather than a proposal, so they are refused instead.
 */
export const UPLOAD_PATH_GROUP: Readonly<Record<UploadPurpose, UploadPathGroup>> = Object.freeze({
  [DirectUpload.GeneralAppendix]: UploadPathGroup.ProposalUploads,
  [DirectUpload.EthicVote]: UploadPathGroup.ProposalUploads,
  [DirectUpload.EthicVoteDeclarationOfNonResponsibility]: UploadPathGroup.ProposalUploads,
  [DirectUpload.AdditionalDocument]: UploadPathGroup.ProposalUploads,
  [DirectUpload.ContractAppendix]: UploadPathGroup.ProposalUploads,
  [DirectUpload.ProjectLogo]: UploadPathGroup.ProposalUploads,

  [UseCaseUpload.ContractCondition]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.ContractDraft]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.LocationContract]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.ResearcherContract]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.SkipContract]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.FeasibilityQuery]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.ProposalPDF]: UploadPathGroup.ProposalUploads,
  [UseCaseUpload.ReportUpload]: UploadPathGroup.ProposalUploads,

  [ConfigUpload.AlertBannerLogo]: UploadPathGroup.ConfigurationUploads,
  [ConfigUpload.DataDictionaryWaveFile]: UploadPathGroup.ConfigurationUploads,
  [ConfigUpload.VariableTemplate]: UploadPathGroup.ConfigurationUploads,

  // A researcher's marked template belongs to an application, but no application relies on this path yet, so a
  // file that could not be scanned is refused rather than kept.
  [ApplicationUpload.VariableSelectionFile]: UploadPathGroup.ConfigurationUploads,
});

/**
 * Bytes already held by the API carry no purpose: promotion between buckets re-reads an object a
 * proposal upload path already admitted, so it is treated as one of those uploads.
 */
export const getUploadPathGroup = (purpose?: UploadPurpose): UploadPathGroup =>
  purpose === undefined ? UploadPathGroup.ProposalUploads : UPLOAD_PATH_GROUP[purpose];
