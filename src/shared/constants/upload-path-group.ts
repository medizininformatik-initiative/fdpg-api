import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ApplicationUpload, ConfigUpload, UploadPurpose } from '../enums/upload-purpose.enum';
import { UploadPathGroup } from '../enums/upload-path-group.enum';

/** What an upload path does with a file whose content contradicts its declared type (FDPG-45). */
export enum TypeMismatchRule {
  /**
   * Follows `UPLOAD_TYPE_CHECK_MODE`, which observes unless it is set to `enforce`: the mismatch is logged and
   * the file kept. Today's paths take this rule, so their behaviour stays as it is (PHASE1-RULES decision 11).
   */
  ByMode = 'BY_MODE',
  /** Always refused, whatever the mode says. */
  Refuse = 'REFUSE',
}

export interface UploadPathRule {
  /** What happens while the scanner cannot be reached (FDPG-46). */
  group: UploadPathGroup;
  /** What happens to a file whose content contradicts its declared type (FDPG-45). */
  typeMismatch: TypeMismatchRule;
}

/** A path that MII, DIfE or the portal used before Phase 1: it fails open and keeps today's light type check. */
const EXISTING_PATH: UploadPathRule = Object.freeze({
  group: UploadPathGroup.ProposalUploads,
  typeMismatch: TypeMismatchRule.ByMode,
});

/**
 * The one table that decides, per upload purpose, both the outage policy and the type check (S8). Exhaustive on
 * purpose: a purpose added later fails to compile until its rule is chosen, instead of inheriting a default
 * nobody decided.
 *
 * Today's paths fail open and only log a type mismatch, so an MII user never meets a new refusal (decision 11).
 * Phase 1's paths fail closed. The group of today's paths keeps its historical name `PROPOSAL_UPLOADS`, which
 * the setting `AV_FAIL_OPEN_PROPOSAL_UPLOADS` names; it also holds the alert banner logo, a path from before
 * Phase 1.
 */
export const UPLOAD_PATH_RULES: Readonly<Record<UploadPurpose, UploadPathRule>> = Object.freeze({
  [DirectUpload.GeneralAppendix]: EXISTING_PATH,
  [DirectUpload.EthicVote]: EXISTING_PATH,
  [DirectUpload.EthicVoteDeclarationOfNonResponsibility]: EXISTING_PATH,
  [DirectUpload.AdditionalDocument]: EXISTING_PATH,
  [DirectUpload.ContractAppendix]: EXISTING_PATH,
  [DirectUpload.ProjectLogo]: EXISTING_PATH,

  [UseCaseUpload.ContractCondition]: EXISTING_PATH,
  [UseCaseUpload.ContractDraft]: EXISTING_PATH,
  [UseCaseUpload.LocationContract]: EXISTING_PATH,
  [UseCaseUpload.ResearcherContract]: EXISTING_PATH,
  [UseCaseUpload.SkipContract]: EXISTING_PATH,
  [UseCaseUpload.FeasibilityQuery]: EXISTING_PATH,
  [UseCaseUpload.ProposalPDF]: EXISTING_PATH,
  [UseCaseUpload.ReportUpload]: EXISTING_PATH,

  [ConfigUpload.AlertBannerLogo]: EXISTING_PATH,

  // The data dictionary keeps the light type check: its own reader reports a file that is not a data package,
  // with the reason, in the file's problem list (FDPG-30). A refusal at the gate would say less.
  [ConfigUpload.DataDictionaryWaveFile]: {
    group: UploadPathGroup.ConfigurationUploads,
    typeMismatch: TypeMismatchRule.ByMode,
  },
  // The Method A spreadsheets are read by the API itself, and a file whose content is not what it claims to be
  // is read wrongly rather than read not at all.
  [ConfigUpload.VariableTemplate]: {
    group: UploadPathGroup.ConfigurationUploads,
    typeMismatch: TypeMismatchRule.Refuse,
  },
  // The pictures of the guide page and of the guidance are shown to researchers inside the portal. Their type is
  // read from the bytes first; a file whose content contradicts that type is refused.
  [ConfigUpload.GuideImage]: {
    group: UploadPathGroup.ConfigurationUploads,
    typeMismatch: TypeMismatchRule.Refuse,
  },
  [ConfigUpload.GuidanceImage]: {
    group: UploadPathGroup.ConfigurationUploads,
    typeMismatch: TypeMismatchRule.Refuse,
  },
  // Admin's spreadsheet of data holders is read by the API itself and was never uploaded before Phase 1 (FDPG-26).
  [ConfigUpload.DataHolderImport]: {
    group: UploadPathGroup.ConfigurationUploads,
    typeMismatch: TypeMismatchRule.Refuse,
  },
  // A researcher's marked template belongs to an application, but no application relied on this path before
  // Phase 1, so a file that could not be scanned is refused rather than kept.
  [ApplicationUpload.VariableSelectionFile]: {
    group: UploadPathGroup.ConfigurationUploads,
    typeMismatch: TypeMismatchRule.Refuse,
  },
});

/**
 * Bytes already held by the API carry no purpose: promotion between buckets re-reads an object a
 * proposal upload path already admitted, so it is treated as one of those uploads.
 */
export const getUploadPathGroup = (purpose?: UploadPurpose): UploadPathGroup =>
  purpose === undefined ? UploadPathGroup.ProposalUploads : UPLOAD_PATH_RULES[purpose].group;
