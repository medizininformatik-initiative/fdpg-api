/**
 * Why the free-text answer of page 3 was refused. The refusal carries these in the `problems` list the answer
 * check uses, so one list covers the whole page; the web app shows them through `proposal.answerProblem_<code>`.
 */
export enum VariableTextErrorCode {
  TooLong = 'VARIABLE_TEXT_TOO_LONG',
  Missing = 'VARIABLE_TEXT_MISSING',
}

/**
 * Which document the page-3 settings a DataSourceAdmin reads come from. It is what the settings page says
 * about them: they sit in the draft, they wait for Admin, they are as last released, or there is no form yet.
 */
export enum VariablesSettingsSource {
  /** The open draft, which a save changes. A sent-back version is the open draft again. */
  Draft = 'DRAFT',
  /** The version that waits for Admin. Saving is refused until it is released or sent back. */
  Pending = 'PENDING',
  /** The newest released version; the next save starts a draft that follows it. */
  Released = 'RELEASED',
  /** The data source has no form document at all; the next save creates its draft. */
  None = 'NONE',
}
