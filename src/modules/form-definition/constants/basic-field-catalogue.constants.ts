import { BasicFieldRequired, BasicFieldSwitch, WizardPage } from '../enum/form-definition.enum';

export interface IBasicField {
  /** Stable key; a form definition's `basicFields` rows point at it. */
  key: string;
  /** Item of client document D2 "Felder Basisantrag". */
  d2: string;
  page: WizardPage;
  switch: BasicFieldSwitch;
  required: BasicFieldRequired;
  /** For `WITH_PARENT`: the field it depends on. */
  parent?: string;
  /** Where today's proposal keeps the answer; empty when the configured data source keeps its own answer. */
  storage?: string;
}

/**
 * The basic fields of a configured application form (FDPG-7), from D2 and W-4 decision 3, in the order
 * the prototype shows them (`mockups/kit/db.js`, `basicFields`). Labels and limits are today's and come
 * from the web app's locale files, not from here.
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
