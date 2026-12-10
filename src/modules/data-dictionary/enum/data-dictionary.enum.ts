/** Where a wave file stands. Read from its release requests in `config-releases`, never stored on the file. */
export enum WaveFileStatus {
  /** Uploaded; no release requested yet. A new upload of the same wave replaces it; "Discard" removes it. */
  Draft = 'DRAFT',
  /** "Request release" was sent; Admin has not answered. */
  Pending = 'PENDING',
  /** Admin sent the request back. Works like a draft. */
  SentBack = 'SENT_BACK',
  /** Admin released it. It never changes; researchers choose from it. */
  Released = 'RELEASED',
  /** Released earlier and replaced by a later release of the same wave. */
  Retired = 'RETIRED',
}

export enum ProblemLevel {
  /** Blocks "Request release". */
  Error = 'ERROR',
  /** Shown; does not block. */
  Warning = 'WARNING',
}

/**
 * The checks of a wave file (FDPG-30). The web app turns each code into text through the locale key
 * `dataDictionary.problem.<code>`, so FDPG's messages exist in German and English and the dictionary's own texts
 * are only quoted.
 */
export enum ProblemCode {
  // Errors
  InvalidJson = 'INVALID_JSON',
  NotADataPackage = 'NOT_A_DATA_PACKAGE',
  NoVariables = 'NO_VARIABLES',
  FieldWithoutName = 'FIELD_WITHOUT_NAME',
  NoVersion = 'NO_VERSION',
  VersionAlreadyReleased = 'VERSION_ALREADY_RELEASED',
  WaveIdMismatch = 'WAVE_ID_MISMATCH',
  DuplicateName = 'DUPLICATE_NAME',
  UnknownType = 'UNKNOWN_TYPE',
  LimitDoesNotFitType = 'LIMIT_DOES_NOT_FIT_TYPE',
  MinimumAboveMaximum = 'MINIMUM_ABOVE_MAXIMUM',
  CategoryIncomplete = 'CATEGORY_INCOMPLETE',
  CategoryNotInEnum = 'CATEGORY_NOT_IN_ENUM',
  NoLevel1 = 'NO_LEVEL_1',
  // Warnings
  NoLevel2 = 'NO_LEVEL_2',
  DerivedFromUnknown = 'DERIVED_FROM_UNKNOWN',
  UnknownProperty = 'UNKNOWN_PROPERTY',
}
