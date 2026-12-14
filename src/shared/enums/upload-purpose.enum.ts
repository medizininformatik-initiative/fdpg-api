import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';

/** Uploads that belong to the portal configuration rather than to a proposal. */
export enum ConfigUpload {
  AlertBannerLogo = 'ALERT_BANNER_LOGO',
  DataDictionaryWaveFile = 'DATA_DICTIONARY_WAVE_FILE',
}

/**
 * What a file is being uploaded for. The accepted types belong to the use case, not to the
 * route: one route can serve several purposes, and several routes can serve one purpose.
 */
export type UploadPurpose = DirectUpload | UseCaseUpload | ConfigUpload;
