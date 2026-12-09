import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ConfigUpload, UploadPurpose } from '../enums/upload-purpose.enum';

/**
 * Every type the upload routes accept.
 *
 * Frozen on purpose. Deriving it from `SupportedMimetype` made every addition to that enum widen
 * every upload route at once.
 */
export const ALL_UPLOAD_MIMETYPES: readonly SupportedMimetype[] = Object.freeze([
  SupportedMimetype.Json,
  SupportedMimetype.Zip,
  SupportedMimetype.MsExcel,
  SupportedMimetype.MsPowerpoint,
  SupportedMimetype.MsWord,
  SupportedMimetype.MsPowerpointX,
  SupportedMimetype.MsExcelX,
  SupportedMimetype.MsWordX,
  SupportedMimetype.Pdf,
  SupportedMimetype.Postscript,
  SupportedMimetype.RtfApplication,
  SupportedMimetype.OpendocumentChart,
  SupportedMimetype.OpendocumentFormula,
  SupportedMimetype.OpendocumentGraphics,
  SupportedMimetype.OpendocumentImage,
  SupportedMimetype.OpendocumentPresentation,
  SupportedMimetype.OpendocumentSpreadsheet,
  SupportedMimetype.OpendocumentText,
  SupportedMimetype.XmlApplication,
  SupportedMimetype.Latex,
  SupportedMimetype.Bmp,
  SupportedMimetype.XBmp,
  SupportedMimetype.XmsBmp,
  SupportedMimetype.Jpeg,
  SupportedMimetype.Png,
  SupportedMimetype.Svg,
  SupportedMimetype.Tiff,
  SupportedMimetype.Gif,
  SupportedMimetype.Text,
  SupportedMimetype.RichText,
  SupportedMimetype.RtfText,
  SupportedMimetype.XmlText,
  SupportedMimetype.Heif,
  SupportedMimetype.Heic,
]);

export const IMAGE_UPLOAD_MIMETYPES: readonly SupportedMimetype[] = Object.freeze([
  SupportedMimetype.Jpeg,
  SupportedMimetype.Png,
  SupportedMimetype.Bmp,
  SupportedMimetype.Svg,
  SupportedMimetype.Tiff,
  SupportedMimetype.Gif,
  SupportedMimetype.Heic,
  SupportedMimetype.Heif,
]);

export const PDF_UPLOAD_MIMETYPES: readonly SupportedMimetype[] = Object.freeze([SupportedMimetype.Pdf]);

/**
 * The Kubernetes ingress accepts 25 MB, so the API limit has to strike first for the client to
 * receive the API's own error instead of the ingress error page.
 */
export const MAX_UPLOAD_BYTES = 24_000_000;

/**
 * The types each upload purpose accepts. The list belongs to the use case, not to the route: one
 * route can serve several purposes, and several routes can serve one purpose.
 */
export const UPLOAD_ALLOWED_MIMETYPES: Readonly<Record<UploadPurpose, readonly SupportedMimetype[]>> = Object.freeze({
  [DirectUpload.GeneralAppendix]: ALL_UPLOAD_MIMETYPES,
  [DirectUpload.EthicVote]: ALL_UPLOAD_MIMETYPES,
  [DirectUpload.EthicVoteDeclarationOfNonResponsibility]: ALL_UPLOAD_MIMETYPES,
  [DirectUpload.AdditionalDocument]: ALL_UPLOAD_MIMETYPES,
  [DirectUpload.ContractAppendix]: ALL_UPLOAD_MIMETYPES,
  [DirectUpload.ProjectLogo]: ALL_UPLOAD_MIMETYPES,

  [UseCaseUpload.ContractCondition]: ALL_UPLOAD_MIMETYPES,
  [UseCaseUpload.ContractDraft]: ALL_UPLOAD_MIMETYPES,
  [UseCaseUpload.LocationContract]: ALL_UPLOAD_MIMETYPES,
  [UseCaseUpload.ResearcherContract]: ALL_UPLOAD_MIMETYPES,
  [UseCaseUpload.SkipContract]: ALL_UPLOAD_MIMETYPES,
  [UseCaseUpload.FeasibilityQuery]: ALL_UPLOAD_MIMETYPES,
  [UseCaseUpload.ProposalPDF]: PDF_UPLOAD_MIMETYPES,
  [UseCaseUpload.ReportUpload]: IMAGE_UPLOAD_MIMETYPES,

  [ConfigUpload.AlertBannerLogo]: ALL_UPLOAD_MIMETYPES,
});
