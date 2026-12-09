/** What a release request releases (minimal release, `PHASE1-RULES.md` decision 14). */
export enum ConfigReleaseKind {
  FormVersion = 'FORM_VERSION',
  Template = 'TEMPLATE',
  /** Delivery B, with FDPG-30. */
  WaveFile = 'WAVE_FILE',
}

export enum ConfigReleaseStatus {
  Pending = 'PENDING',
  Released = 'RELEASED',
  SentBack = 'SENT_BACK',
}
