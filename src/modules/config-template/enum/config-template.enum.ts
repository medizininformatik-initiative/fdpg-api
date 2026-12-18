/**
 * Where a template version stands. Like a wave file, a template keeps no status of its own: it is read from the
 * template's release requests in `config-releases`.
 */
export enum TemplateStatus {
  /** Uploaded, never asked for release. */
  Draft = 'DRAFT',
  /** Waiting for Admin. */
  Pending = 'PENDING',
  /** Admin sent it back with a reason; the DataSourceAdmin can correct it and ask again. */
  SentBack = 'SENT_BACK',
  /** The version researchers download. */
  Released = 'RELEASED',
  /** Released once, replaced by a later release. */
  Retired = 'RETIRED',
}
