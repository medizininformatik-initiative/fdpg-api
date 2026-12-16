/**
 * The basic fields an application to a configured data source may leave empty (FDPG-7, "Agreed with TMF"): project
 * abbreviation, project duration and project responsible are never required, and a data source can switch them
 * off. MII and legacy DIfE applications keep today's rules: these helpers say "configured" only for an application
 * that holds a configured data source, and an application never holds both (PHASE1-RULES decision 1).
 */

type WithConfiguredParts = { configuredDataSources?: unknown[] | null } | null | undefined;

/** The application holds a configured data source. */
export const isConfiguredApplication = (application: WithConfiguredParts): boolean =>
  (application?.configuredDataSources?.length ?? 0) > 0;

/** A string with at least one character that is not white space. */
export const hasText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** The project abbreviation is left empty in an application to a configured data source. */
export const isAbbreviationLeftEmpty = (application: WithConfiguredParts & { projectAbbreviation?: unknown }): boolean =>
  isConfiguredApplication(application) && !hasText(application?.projectAbbreviation);

const RESEARCHER_TEXTS = ['title', 'firstName', 'lastName', 'affiliation', 'email'] as const;
/** The country is left out: the web app fills in Germany before the researcher types anything. */
const INSTITUTE_TEXTS = ['miiLocation', 'name', 'streetAddress', 'houseNumber', 'postalCode', 'city', 'email'] as const;

const textsOf = (part?: object | null): Record<string, unknown> => (part ?? {}) as Record<string, unknown>;

interface IResponsibleLike {
  projectResponsibility?: { applicantIsProjectResponsible?: boolean } | null;
  researcher?: object | null;
  institute?: object | null;
}

/**
 * The researcher answered the "project responsible" block: ticked that the applicant is responsible, or typed in a
 * person or an institution. The category is left out: the web app fills it in when the page opens. A block with an
 * answer is checked as today, so a responsible person is complete or absent, never half filled in.
 */
export const hasResponsibleAnswer = (responsible?: IResponsibleLike | null): boolean => {
  if (!responsible) {
    return false;
  }
  if (responsible.projectResponsibility?.applicantIsProjectResponsible === true) {
    return true;
  }
  return (
    RESEARCHER_TEXTS.some((key) => hasText(textsOf(responsible.researcher)[key])) ||
    INSTITUTE_TEXTS.some((key) => hasText(textsOf(responsible.institute)[key]))
  );
};

/** The "project responsible" block is checked: always for MII and DIfE, once answered for a configured application. */
export const mustValidateResponsible = (
  application: WithConfiguredParts & { projectResponsible?: IResponsibleLike | null },
): boolean => !isConfiguredApplication(application) || hasResponsibleAnswer(application?.projectResponsible);
