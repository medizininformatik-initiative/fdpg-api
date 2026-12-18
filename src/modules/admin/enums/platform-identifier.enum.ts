export enum PlatformIdentifier {
  Mii = 'MII',
  /**
   * Legacy DIfE display (PHASE1-RULES decision 2). The built-in DIfE is retired: no new application takes it, and
   * the applications that hold it open read-only. The stored value stays `'DIFE'`, so no migration is needed. The
   * configured DIfE has the key `DIFE` too, but lives only in `configuredDataSources`; never compare it with this.
   */
  LegacyDife = 'DIFE',
}
