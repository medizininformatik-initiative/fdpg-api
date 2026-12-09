/** The one variable method of a configured data source (`PHASE1-RULES.md` decision 8). MII keeps its query file. */
export enum VariableMethod {
  /** Template file the researcher marks. */
  A = 'A',
  /** Data dictionary, one file per wave. Delivery B. */
  B = 'B',
  /** Free text (and, from delivery B, an optional file). */
  C = 'C',
}

/** Methods that can be switched on in delivery A (`delivery-a/TEAM-SPLIT.md`). */
export const VARIABLE_METHODS_IN_DELIVERY_A: readonly VariableMethod[] = [VariableMethod.A, VariableMethod.C];

export enum DataSourceConfigStatus {
  /** Created, hidden from researchers. */
  InSetup = 'IN_SETUP',
  /** Shown on page 1 once everything researchers need is released. */
  Active = 'ACTIVE',
  /** Switched off by Admin: gone from page 1; started applications keep it. */
  Paused = 'PAUSED',
}
