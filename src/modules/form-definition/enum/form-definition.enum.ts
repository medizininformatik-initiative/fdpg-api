/** Where a form definition stands. One editable draft and one pending version per data source at a time. */
export enum FormDefinitionState {
  Draft = 'DRAFT',
  /** Waiting for Admin's release (minimal release, `config-releases`). */
  Pending = 'PENDING',
  /** Released: has its version number and never changes. */
  Released = 'RELEASED',
  /** Sent back by Admin with a reason; the DataSourceAdmin edits it again. */
  SentBack = 'SENT_BACK',
}

/** States the DataSourceAdmin can still edit. */
export const EDITABLE_FORM_STATES: readonly FormDefinitionState[] = [
  FormDefinitionState.Draft,
  FormDefinitionState.SentBack,
];

/** The core element types of delivery A (FDPG-10). The rest of FDPG-10 is delivery B. */
export enum FormElementType {
  ShortText = 'SHORT_TEXT',
  LongText = 'LONG_TEXT',
  SingleChoice = 'SINGLE_CHOICE',
  MultipleChoice = 'MULTIPLE_CHOICE',
  Dropdown = 'DROPDOWN',
  Date = 'DATE',
  /** A heading between questions (FDPG-12). Its text is `label`. Not answerable. */
  Heading = 'HEADING',
  /** An information text between questions (FDPG-12): `text`, plain with line breaks; `label` an optional title. */
  Info = 'INFO',
}

export const CHOICE_ELEMENT_TYPES: readonly FormElementType[] = [
  FormElementType.SingleChoice,
  FormElementType.MultipleChoice,
  FormElementType.Dropdown,
];

/** Elements researchers read but do not answer (FDPG-12): never required, no help text, no answer. */
export const NOT_ANSWERABLE_ELEMENT_TYPES: readonly FormElementType[] = [FormElementType.Heading, FormElementType.Info];

export const isAnswerableType = (type: FormElementType): boolean => !NOT_ANSWERABLE_ELEMENT_TYPES.includes(type);

/**
 * Pages of the configured wizard. Page 1 (data sources), 2 (guide) and 9 (final check) are not
 * built from the data source's form; own questions go on pages 3 to 8.
 */
export enum WizardPage {
  DataSources = 1,
  Guide = 2,
  Variables = 3,
  Cohort = 4,
  DataUsage = 5,
  ProjectDetails = 6,
  Participants = 7,
  ResearchProject = 8,
  FinalCheck = 9,
}

export const FIRST_FORM_PAGE = WizardPage.Variables;
export const LAST_FORM_PAGE = WizardPage.ResearchProject;

/** How a data source may switch a basic field (W-4 decision 3). */
export enum BasicFieldSwitch {
  /** Always shown; the data source cannot switch it off. */
  AlwaysOn = 'ALWAYS_ON',
  /** The data source switches it on or off. */
  OnOff = 'ON_OFF',
  /** Shown only when its parent field is on. */
  WithParent = 'WITH_PARENT',
}

/** Whether "Required" is the data source's choice. */
export enum BasicFieldRequired {
  Always = 'ALWAYS',
  Never = 'NEVER',
  DataSourceChooses = 'DATA_SOURCE_CHOOSES',
}
