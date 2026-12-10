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
