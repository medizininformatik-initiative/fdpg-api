/**
 * The two groups of upload paths that decide what happens while the scanner is unreachable.
 *
 * The group, not the call site, is the only thing that decides an outage outcome, so one upload
 * cannot meet two gates that disagree.
 */
export enum UploadPathGroup {
  /**
   * Uploads a researcher or a reviewer makes while working on a proposal. MII already relies on
   * these paths, so an outage must not refuse them.
   */
  ProposalUploads = 'PROPOSAL_UPLOADS',
  /**
   * Uploads that configure the platform itself, made by an administrator. Nobody's proposal work
   * depends on one going through, so an outage refuses them.
   */
  ConfigurationUploads = 'CONFIGURATION_UPLOADS',
}
