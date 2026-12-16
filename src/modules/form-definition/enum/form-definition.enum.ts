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

/**
 * The element types a DataSourceAdmin combines freely (FDPG-9, FDPG-10). The first eight are the core types; groups,
 * lists with suggestions, date ranges and formatted texts complete FDPG-10's list (review B6).
 */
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
  /**
   * A group of questions (fieldset, FDPG-10): a titled box (`label`) on one page. Questions join it with `groupId`.
   * Not answerable, never a follow-up.
   */
  Group = 'GROUP',
  /**
   * A list with suggestions (datalist, FDPG-10): researchers type their own entries or pick from `options`, which
   * the DataSourceAdmin sets in German and English. The answer is a list of texts.
   */
  SuggestList = 'SUGGEST_LIST',
  /** A date range (FDPG-10): `{ from, to }`, each `YYYY-MM-DD`; "to" not before "from". */
  DateRange = 'DATE_RANGE',
  /**
   * A formatted text between questions (FDPG-10): `text` holds formatted text, cleaned on save with the guide's
   * formatted-text rules; `label` an optional title. Not answerable.
   */
  FormattedText = 'FORMATTED_TEXT',
}

/** The questions with fixed options: the triggers of follow-up questions and the hosts of "please specify". */
export const CHOICE_ELEMENT_TYPES: readonly FormElementType[] = [
  FormElementType.SingleChoice,
  FormElementType.MultipleChoice,
  FormElementType.Dropdown,
];

/** The types that carry `options`: the choice questions and the suggestions of a list with suggestions. */
export const OPTION_ELEMENT_TYPES: readonly FormElementType[] = [...CHOICE_ELEMENT_TYPES, FormElementType.SuggestList];

/** Elements researchers read but do not answer (FDPG-10, FDPG-12): never required, no help text, no answer. */
export const NOT_ANSWERABLE_ELEMENT_TYPES: readonly FormElementType[] = [
  FormElementType.Heading,
  FormElementType.Info,
  FormElementType.Group,
  FormElementType.FormattedText,
];

export const isAnswerableType = (type: FormElementType): boolean => !NOT_ANSWERABLE_ELEMENT_TYPES.includes(type);

/** The format a short text checks at hand-in (FDPG-10 "short-text formats"). Unset: any text. */
export enum ShortTextFormat {
  Email = 'EMAIL',
  Number = 'NUMBER',
  Url = 'URL',
}

/**
 * The width of an answer box (FDPG-10 "basic styles"). A fixed choice the web app maps to its own classes; the
 * DataSourceAdmin never writes CSS. Unset: full width.
 */
export enum ElementWidth {
  Full = 'FULL',
  Medium = 'MEDIUM',
  Short = 'SHORT',
}

/** The types whose answer box takes a width. */
export const WIDTH_ELEMENT_TYPES: readonly FormElementType[] = [
  FormElementType.ShortText,
  FormElementType.Date,
  FormElementType.DateRange,
  FormElementType.Dropdown,
  FormElementType.SuggestList,
];

/**
 * How an information text or formatted text stands out (FDPG-10 "basic styles", the prototype's note styles). A
 * fixed choice mapped to the web app's own classes. Unset: a note box.
 */
export enum TextEmphasis {
  Note = 'NOTE',
  Important = 'IMPORTANT',
  Plain = 'PLAIN',
}

/** The types that take an emphasis. */
export const EMPHASIS_ELEMENT_TYPES: readonly FormElementType[] = [FormElementType.Info, FormElementType.FormattedText];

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
