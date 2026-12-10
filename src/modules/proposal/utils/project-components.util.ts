import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import type { ProjectComponentGetDto } from '../dto/proposal/project-component.dto';
import type { SetDizConditionApprovalDto } from '../dto/set-diz-condition-approval.dto';
import type { SetProjectComponentsDto } from '../dto/set-project-components.dto';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { DIFEProposalTypeOfUse, ProposalTypeOfUse } from '../enums/proposal-type-of-use.enum';

export const PROJECT_COMPONENTS_MAX_COUNT = 30;
export const PROJECT_COMPONENT_NAME_MAX_LENGTH = 200;
export const PROJECT_COMPONENT_REMOVED_SUFFIX = ' (removed)';
export const PROJECT_COMPONENTS_CSV_SEPARATOR = '; ';
export const PROJECT_COMPONENT_EDIT_STATUSES: readonly ProposalStatus[] = [
  ProposalStatus.LocationCheck,
  ProposalStatus.Contracting,
];
const STATUSES_BEFORE_LOCATION_CHECK: readonly ProposalStatus[] = [
  ProposalStatus.Draft,
  ProposalStatus.FdpgCheck,
  ProposalStatus.Rework,
];

// English texts of the typeOfUse_* keys in fdpg-webapp src/locales/en.json, copied on 23 November 2026.
// Entries are stored as plain text and never translated (FDPG-48, decision Q5). The map order is the list order.
const MII_TYPE_OF_USE_NAMES: ReadonlyArray<[ProposalTypeOfUse, string]> = [
  [ProposalTypeOfUse.Distributed, 'Analyzes are distributed'],
  [ProposalTypeOfUse.Centralized, 'Data is brought together and analyzed centrally'],
  [ProposalTypeOfUse.Biosample, 'Biological samples are analysed'],
];
// Legacy DIfE display (PHASE1-RULES decision 2)
const DIFE_TYPE_OF_USE_NAMES: ReadonlyArray<[DIFEProposalTypeOfUse, string]> = [
  [DIFEProposalTypeOfUse.DATA_SHIELD, 'DataSHIELD'],
  [DIFEProposalTypeOfUse.EXTERNAL_SR, 'External Server'],
  [DIFEProposalTypeOfUse.INTERNAL_SR, 'Internal SAS/R server'],
];

// Structural types, so that both proposal documents and lean query results (migration) can be passed.
interface StoredProjectComponent {
  _id?: unknown;
  name: string;
  crossedOut?: boolean;
}

interface LocationAnswer {
  location: string;
  projectComponentIds?: string[];
}

interface ProposalTypeOfUseSource {
  selectedDataSources?: PlatformIdentifier[];
  userProject?: { typeOfUse?: { usage?: string[]; difeUsage?: string[] } };
}

interface ProposalWithProjectComponents extends ProposalTypeOfUseSource {
  status?: ProposalStatus;
  projectComponents?: StoredProjectComponent[];
  conditionalApprovals?: LocationAnswer[];
  uacApprovals?: LocationAnswer[];
}

const pickNames = <T extends string>(names: ReadonlyArray<[T, string]>, ticked: unknown): string[] =>
  Array.isArray(ticked) ? names.filter(([value]) => ticked.includes(value)).map(([, name]) => name) : [];

const normaliseName = (name: string): string => name.trim().toLowerCase();

const throwInvalid = (code: BadRequestError, property: string, constraint: string, message: string): never => {
  throw new ValidationException([new ValidationErrorInfo({ constraint, message, property, code })]);
};

const throwInvalidList = (constraint: string, message: string): never =>
  throwInvalid(BadRequestError.ProjectComponentsInvalid, 'projectComponents', constraint, message);

const throwInvalidSelection = (constraint: string, message: string): never =>
  throwInvalid(BadRequestError.ProjectComponentSelectionInvalid, 'projectComponentIds', constraint, message);

const getLocationAnswer = (proposal: ProposalWithProjectComponents, location: string): LocationAnswer | undefined =>
  proposal.conditionalApprovals?.find((answer) => answer.location === location) ??
  proposal.uacApprovals?.find((answer) => answer.location === location);

/** The ticked types of use in English, MII first. `usage` counts only for MII projects, `difeUsage` only for DIfE. */
export const buildInitialProjectComponentNames = (proposal: ProposalTypeOfUseSource): string[] => {
  const selectedDataSources = proposal?.selectedDataSources ?? [];
  const typeOfUse = proposal?.userProject?.typeOfUse;
  // Older proposals have no data source and are MII proposals.
  const isMii = selectedDataSources.length === 0 || selectedDataSources.includes(PlatformIdentifier.Mii);
  // Legacy DIfE display (PHASE1-RULES decision 2)
  const isDife = selectedDataSources.includes(PlatformIdentifier.LegacyDife);

  return [
    ...(isMii ? pickNames(MII_TYPE_OF_USE_NAMES, typeOfUse?.usage) : []),
    ...(isDife ? pickNames(DIFE_TYPE_OF_USE_NAMES, typeOfUse?.difeUsage) : []),
  ];
};

export const getProjectComponentsForOutput = (proposal: ProposalWithProjectComponents): ProjectComponentGetDto[] => {
  if (proposal?.projectComponents?.length) {
    return proposal.projectComponents.map((component) => ({
      _id: String(component._id),
      name: component.name,
      crossedOut: !!component.crossedOut,
    }));
  }

  if (STATUSES_BEFORE_LOCATION_CHECK.includes(proposal?.status)) {
    return buildInitialProjectComponentNames(proposal).map((name) => ({ name, crossedOut: false }));
  }

  return [];
};

/** Ids that any location ticked, in a conditional approval (whatever FDPG decided on it) or a UAC approval. */
export const getTickedProjectComponentIds = (proposal: ProposalWithProjectComponents): Set<string> =>
  new Set(
    [...(proposal.conditionalApprovals ?? []), ...(proposal.uacApprovals ?? [])].flatMap((answer) =>
      (answer.projectComponentIds ?? []).map(String),
    ),
  );

export const validateProjectComponentsUpdate = (
  proposal: ProposalWithProjectComponents,
  dto: SetProjectComponentsDto,
): void => {
  const storedById = new Map((proposal.projectComponents ?? []).map((component) => [String(component._id), component]));
  // An entry without _id (or with null) is new.
  const entries = dto.projectComponents.map((entry) => ({ ...entry, _id: entry._id ?? undefined }));

  const sentIds = new Set<string>();
  for (const { _id } of entries) {
    if (_id === undefined) {
      continue;
    }
    if (!storedById.has(_id)) {
      throwInvalidList('projectComponentUnknown', `Project component ${_id} does not exist`);
    }
    if (sentIds.has(_id)) {
      throwInvalidList('projectComponentDuplicateId', `Project component ${_id} is listed more than once`);
    }
    sentIds.add(_id);
  }

  const names = new Set<string>();
  for (const { name } of entries) {
    const normalisedName = normaliseName(name);
    if (names.has(normalisedName)) {
      throwInvalidList('projectComponentDuplicateName', `The name "${name.trim()}" is used more than once`);
    }
    names.add(normalisedName);
  }

  const tickedIds = getTickedProjectComponentIds(proposal);
  for (const id of storedById.keys()) {
    if (tickedIds.has(id) && !sentIds.has(id)) {
      throwInvalidList(
        'projectComponentTicked',
        `Project component ${id} was ticked by a location and cannot be removed. Cross it out instead`,
      );
    }
  }

  for (const { _id, name, crossedOut } of entries) {
    const isCrossedOutToday = _id !== undefined && !!storedById.get(_id).crossedOut;
    if (crossedOut && !isCrossedOutToday && !(_id !== undefined && tickedIds.has(_id))) {
      const label = _id ?? `"${name.trim()}"`;
      throwInvalidList(
        'projectComponentNotTicked',
        `Project component ${label} was not ticked by any location. Remove it instead of crossing it out`,
      );
    }
  }

  if (entries.every(({ crossedOut }) => crossedOut)) {
    throwInvalidList(
      'projectComponentActiveRequired',
      'At least one project component must remain that is not crossed out',
    );
  }
};

/**
 * Checks the project components a DIZ member ticked in "Please, process the UAC conditions".
 * Returns undefined for a decline, otherwise the ids without duplicates in the order of the list.
 * Must run before the location's current answer is replaced: a crossed-out entry stays selectable
 * only when that answer already contains it.
 */
export const normaliseDizProjectComponentSelection = (
  proposal: ProposalWithProjectComponents,
  location: string,
  vote: Pick<SetDizConditionApprovalDto, 'value' | 'projectComponentIds'>,
): string[] | undefined => {
  if (vote.value !== true) {
    return undefined;
  }

  const components = proposal.projectComponents ?? [];
  const componentsById = new Map(components.map((component) => [String(component._id), component]));
  const selectedIds = new Set((vote.projectComponentIds ?? []).map(String));

  const hasActiveComponent = components.some((component) => !component.crossedOut);
  const hasActiveSelection = [...selectedIds].some(
    (id) => componentsById.has(id) && !componentsById.get(id).crossedOut,
  );
  if (hasActiveComponent && !hasActiveSelection) {
    throwInvalidSelection(
      'projectComponentActiveRequired',
      'Select at least one project component that is not crossed out',
    );
  }

  const storedIds = new Set(getLocationAnswer(proposal, location)?.projectComponentIds ?? []);
  for (const id of selectedIds) {
    const component = componentsById.get(id);
    if (!component) {
      throwInvalidSelection('projectComponentUnknown', `Project component ${id} does not exist`);
    }
    if (component.crossedOut && !storedIds.has(id)) {
      throwInvalidSelection(
        'projectComponentCrossedOut',
        `Project component ${id} is crossed out and cannot be selected`,
      );
    }
  }

  return components.map((component) => String(component._id)).filter((id) => selectedIds.has(id));
};

/** The CSV cell of a location: the names it ticked in list order, crossed-out entries marked. */
export const formatProjectComponentsForCsv = (proposal: ProposalWithProjectComponents, location: string): string => {
  const tickedIds = new Set(getLocationAnswer(proposal, location)?.projectComponentIds ?? []);

  return (proposal.projectComponents ?? [])
    .filter((component) => tickedIds.has(String(component._id)))
    .map((component) => (component.crossedOut ? component.name + PROJECT_COMPONENT_REMOVED_SUFFIX : component.name))
    .join(PROJECT_COMPONENTS_CSV_SEPARATOR);
};
