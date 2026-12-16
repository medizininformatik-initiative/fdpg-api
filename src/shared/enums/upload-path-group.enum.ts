/**
 * The two groups of upload paths that decide what happens while the scanner is unreachable.
 *
 * The group, not the call site, is the only thing that decides an outage outcome, so one upload
 * cannot meet two gates that disagree.
 */
export enum UploadPathGroup {
  /**
   * The upload paths from before Phase 1: what a researcher or a reviewer uploads while working on a
   * proposal, and the alert banner logo. MII already relies on these paths, so an outage must not
   * refuse them. The name is historical; `UPLOAD_PATH_RULES` lists the members.
   */
  ProposalUploads = 'PROPOSAL_UPLOADS',
  /**
   * The upload paths Phase 1 added: the data dictionary, the Method A template and the marked
   * template of an application. Nothing of today's work depends on them, so an outage refuses them.
   */
  ConfigurationUploads = 'CONFIGURATION_UPLOADS',
}
