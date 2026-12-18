import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';

/** Uploads that belong to the portal configuration rather than to a proposal. */
export enum ConfigUpload {
  AlertBannerLogo = 'ALERT_BANNER_LOGO',
  DataDictionaryWaveFile = 'DATA_DICTIONARY_WAVE_FILE',
  /** The template file of a Method A data source, which researchers download and mark. */
  VariableTemplate = 'VARIABLE_TEMPLATE',
  /** A picture of the guide page (page 2), uploaded by Admin (FDPG-6). */
  GuideImage = 'GUIDE_IMAGE',
  /** A picture of a Method A data source's guidance for researchers (page 3), uploaded by its DataSourceAdmin or Admin (FDPG-28). */
  GuidanceImage = 'GUIDANCE_IMAGE',
  /** A spreadsheet of data holders Admin imports into the shared list (FDPG-26). */
  DataHolderImport = 'DATA_HOLDER_IMPORT',
}

/** Uploads a researcher makes on a page of an application to a configured data source. */
export enum ApplicationUpload {
  /** The template a researcher marked and uploaded again on page 3 of a Method A data source. */
  VariableSelectionFile = 'VARIABLE_SELECTION_FILE',
}

/**
 * What a file is being uploaded for. The accepted types belong to the use case, not to the
 * route: one route can serve several purposes, and several routes can serve one purpose.
 */
export type UploadPurpose = DirectUpload | UseCaseUpload | ConfigUpload | ApplicationUpload;
