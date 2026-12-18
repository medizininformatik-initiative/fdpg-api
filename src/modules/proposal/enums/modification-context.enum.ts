export enum ModificationContext {
  General = 'GENERAL',
  Publication = 'PUBLICATION',
  Report = 'REPORT',
  /** Deleting the application. Not a change to its content: an old DIfE application can still be deleted. */
  Delete = 'DELETE',
}
