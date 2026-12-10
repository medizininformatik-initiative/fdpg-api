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
