export enum Role {
  Admin = 'Admin',
  FdpgMember = 'FdpgMember',
  DataSourceMember = 'DataSourceMember',
  Researcher = 'Researcher',
  DizMember = 'DizMember',
  UacMember = 'UacMember',
  RegisteringMember = 'RegisteringMember',
  DataManagementOffice = 'DataManagementOffice',
  /**
   * Configures the data sources whose keys are in the account's `assignedDataSources` (FA-36).
   * Never reads application content and never acts on MII.
   */
  DataSourceAdmin = 'DataSourceAdmin',
}
