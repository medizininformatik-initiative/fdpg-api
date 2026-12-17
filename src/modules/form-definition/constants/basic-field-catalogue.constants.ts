import { BasicFieldRequired, BasicFieldSwitch, WizardPage } from '../enum/form-definition.enum';

export interface IBasicField {
  /** Stable key; a form definition's `basicFields` rows point at it. */
  key: string;
  /** Item of client document D2 "Felder Basisantrag". */
  d2: string;
  /** The page whose basic-field switches list it in the form editor and the preview. */
  page: WizardPage;
  /** Where researchers fill it, when that is not `page`. */
  researcherPage?: WizardPage;
  switch: BasicFieldSwitch;
  required: BasicFieldRequired;
  /** For `WITH_PARENT`: the field it depends on. */
  parent?: string;
  /** Where today's proposal keeps the answer; empty when the configured data source keeps its own answer. */
  storage?: string;
  /**
   * Added to the catalogue after forms were stored (FDPG-7, agreed with TMF). A stored draft or version without a row
   * for it asks the field and does not require it, which is what the catalogue's default row says; "Check for
   * problems" does not report the missing row.
   */
  addedLater?: boolean;
}

/**
 * The basic fields of a configured application form (FDPG-7), from D2 and W-4 decision 3, in the order
 * the prototype shows them (`mockups/kit/db.js`, `basicFields`). Labels and limits are today's and come
 * from the web app's locale files, not from here. Project abbreviation, project duration and project responsible
 * are basic fields a data source can switch off and that are never required (Jira FDPG-7, "Agreed with TMF").
 */
export const BASIC_FIELD_CATALOGUE: readonly IBasicField[] = [
  {
    key: 'typeOfUse',
    d2: '1.1',
    page: WizardPage.DataUsage,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Always,
  },
  {
    key: 'projectAbbreviation',
    d2: '1.2',
    // Researchers fill it on page 1, before they choose a data source; the editor lists it with the project
    // details, as the prototype does (`mockups/kit/actions-datasource.js`, EXTRA_BASIC).
    page: WizardPage.ProjectDetails,
    researcherPage: WizardPage.DataSources,
    switch: BasicFieldSwitch.OnOff,
    required: BasicFieldRequired.Never,
    storage: 'projectAbbreviation',
    addedLater: true,
  },
  {
    key: 'projectTitle',
    d2: '1.2',
    page: WizardPage.ProjectDetails,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Always,
    storage: 'userProject.generalProjectInformation.projectTitle',
  },
  {
    key: 'desiredStartTime',
    d2: '1.2',
    page: WizardPage.ProjectDetails,
    switch: BasicFieldSwitch.OnOff,
    required: BasicFieldRequired.Never,
  },
  {
    key: 'keywords',
    d2: '1.2',
    page: WizardPage.ProjectDetails,
    switch: BasicFieldSwitch.OnOff,
    required: BasicFieldRequired.DataSourceChooses,
    storage: 'userProject.generalProjectInformation.keywords',
  },
  {
    key: 'projectDuration',
    d2: '1.2',
    page: WizardPage.ProjectDetails,
    switch: BasicFieldSwitch.OnOff,
    required: BasicFieldRequired.Never,
    storage: 'userProject.generalProjectInformation.projectDuration',
    addedLater: true,
  },
  {
    key: 'projectFunding',
    d2: '1.2',
    page: WizardPage.ProjectDetails,
    switch: BasicFieldSwitch.OnOff,
    required: BasicFieldRequired.DataSourceChooses,
    storage: 'userProject.generalProjectInformation.projectFunding',
  },
  {
    key: 'fundingReferenceNumber',
    d2: '1.2',
    page: WizardPage.ProjectDetails,
    switch: BasicFieldSwitch.WithParent,
    required: BasicFieldRequired.DataSourceChooses,
    parent: 'projectFunding',
    storage: 'userProject.generalProjectInformation.fundingReferenceNumber',
  },
  {
    key: 'personalDetails',
    d2: '1.3',
    page: WizardPage.Participants,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Always,
    storage: 'applicant.researcher',
  },
  {
    key: 'institution',
    d2: '1.3',
    page: WizardPage.Participants,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Always,
    storage: 'applicant.institute',
  },
  {
    key: 'projectResponsible',
    d2: '1.3',
    page: WizardPage.Participants,
    switch: BasicFieldSwitch.OnOff,
    required: BasicFieldRequired.Never,
    storage: 'projectResponsible',
    addedLater: true,
  },
  {
    // "User" (Nutzer): asked and required on page 7 of every application, as today. Listed so the editor, the
    // preview and Admin's field list show every field researchers fill on the page, as the prototype's fixed
    // fields do (`mockups/kit/db.js`, fixedFields; Maria, 17 December 2026). A data source cannot switch it off.
    key: 'projectUser',
    d2: '1.3',
    page: WizardPage.Participants,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Always,
    storage: 'projectUser.projectUserType',
    addedLater: true,
  },
  {
    key: 'participants',
    d2: '1.3',
    page: WizardPage.Participants,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Never,
    storage: 'participants',
  },
  {
    key: 'projectDetails',
    d2: '1.4',
    page: WizardPage.ResearchProject,
    switch: BasicFieldSwitch.AlwaysOn,
    required: BasicFieldRequired.Always,
  },
];

export const BASIC_FIELD_KEYS: ReadonlySet<string> = new Set(BASIC_FIELD_CATALOGUE.map((field) => field.key));
