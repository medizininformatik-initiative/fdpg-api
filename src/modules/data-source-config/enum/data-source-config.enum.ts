/** The one variable method of a configured data source (`PHASE1-RULES.md` decision 8). MII keeps its query file. */
export enum VariableMethod {
  /** Template file the researcher marks. */
  A = 'A',
  /** Data dictionary, one file per wave (decision M-B in `delivery-a/TEAM-SPLIT.md`). */
  B = 'B',
  /** Free text (and, from delivery B, an optional file). */
  C = 'C',
}

export enum DataSourceConfigStatus {
  /** Created and never switched on, hidden from researchers. The only status in which the key can change. */
  InSetup = 'IN_SETUP',
  /** Shown on page 1 once everything researchers need is released. */
  Active = 'ACTIVE',
  /** Switched off by Admin: gone from page 1; started applications keep it. */
  Paused = 'PAUSED',
}

/**
 * What "Before researchers see it" asks of a data source besides "Active" (FDPG-26). Switching on is refused while
 * one is missing.
 */
export enum ReadinessItem {
  /** A Keycloak account with role DataSourceAdmin and the key in `assignedDataSources`. */
  DataSourceAdminAccount = 'DATA_SOURCE_ADMIN_ACCOUNT',
  /** Method A: a released template. Method B: a released wave file of the data dictionary. Method C needs none. */
  VariablesReleased = 'VARIABLES_RELEASED',
  /** The first form version is released. */
  FormVersionReleased = 'FORM_VERSION_RELEASED',
}

/** The state of one step of "Before researchers see it" (FDPG-26). */
export enum ReadinessState {
  Done = 'DONE',
  Missing = 'MISSING',
  /** Keycloak could not be read, so the step cannot be checked now. */
  Unknown = 'UNKNOWN',
}

/** What an entry under "Changes" records (FDPG-57, FDPG-26). */
export enum DataSourceChangeAction {
  /** Admin set the first data holder when creating the data source. */
  First = 'FIRST',
  Added = 'ADDED',
  Removed = 'REMOVED',
  People = 'PEOPLE',
  /** The Hub record was withdrawn and Admin kept the data source visible. */
  WithdrawnKeepVisible = 'WITHDRAWN_KEEP_VISIBLE',
  /** The Hub record was withdrawn and Admin hid the data source. */
  WithdrawnHide = 'WITHDRAWN_HIDE',
}

/** Admin's choice once a data source's Hub record left the Health Study Hub (FDPG-26). */
export enum WithdrawnChoice {
  /** Nothing changes; Admin only acknowledges the withdrawal. */
  KeepVisible = 'KEEP_VISIBLE',
  /** Pauses the data source, as the "Active" switch does. */
  Hide = 'HIDE',
}
