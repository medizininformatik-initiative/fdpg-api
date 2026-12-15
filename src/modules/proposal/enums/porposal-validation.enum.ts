export enum ProposalValidation {
  Default = 'GROUP_DEFAULT',
  IsNotCreation = 'GROUP_IS_NOT_CREATION',
  IsNotDraft = 'GROUP_IS_NOT_DRAFT',
  IsDraft = 'GROUP_IS_DRAFT',
  IsBiosampleType = 'GROUP_IS_BIOSAMPLE_TYPE',
  IsOutput = 'GROUP_IS_OUTPUT',
  IsMiiDataSource = 'GROUP_IS_MII_DATA_SOURCE',
  IsDIFEDataSource = 'GROUP_IS_DIFE_DATA_SOURCE',
  /**
   * An application to a configured data source (FDPG-7): the basic fields a data source can switch off or leave
   * optional are not required here; the form engine checks them against the data source's settings at hand-in.
   */
  IsConfiguredDataSource = 'GROUP_IS_CONFIGURED_DATA_SOURCE',
  IsRework = 'GROUP_IS_REWORK',
  IsRegister = 'GROUP_IS_REGISTER',
  IsNotDraftAndNotRegister = 'GROUP_IS_NOT_DRAFT_AND_NOT_REGISTER',
}
