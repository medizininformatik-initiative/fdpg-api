import { ProblemCode, ProblemLevel } from '../enum/data-dictionary.enum';
import { DictionaryVariable, WaveFileProblem } from '../schema/wave-file.schema';
import {
  FDPG_METADATA,
  FRICTIONLESS_TYPES,
  KNOWN_PROPERTIES,
  LIMIT_CONSTRAINTS,
  QUESTIONNAIRE_PROPERTY,
  TYPES_WITH_LIMITS,
  WAVE_PROPERTY,
} from './data-package.format';
import { findJsonErrorPlace } from './json-error-place';

type JsonObject = Record<string, unknown>;

/** What one file holds, before it is compared with the data source's other files. */
export interface ParsedWavePackage {
  readable: boolean;
  wave: string | null;
  version?: string;
  packageName?: string;
  packageTitle?: string;
  packageDescription?: string;
  variables: DictionaryVariable[];
  extra?: JsonObject;
  problems: WaveFileProblem[];
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    return value.trim() ? value : undefined;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  return undefined;
};

const isBlank = (value: unknown) => value === undefined || value === null;

/** A copy of the object without the given properties. */
const without = (object: JsonObject, ...properties: string[]): JsonObject =>
  Object.fromEntries(Object.entries(object).filter(([property]) => !properties.includes(property)));

/** The value of a limit, if it fits the type; `undefined` if it does not. */
const limitValue = (type: string, value: unknown): number | string | undefined => {
  const asNumber = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  switch (type) {
    case 'integer':
    case 'year':
      return Number.isInteger(asNumber) && (typeof value === 'number' || /^[+-]?\d+$/.test(String(value)))
        ? asNumber
        : undefined;
    case 'number':
      return Number.isFinite(asNumber) && (typeof value === 'number' || String(value).trim() !== '')
        ? asNumber
        : undefined;
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value))
        ? value
        : undefined;
    case 'datetime':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !isNaN(Date.parse(value))
        ? new Date(value).toISOString()
        : undefined;
    case 'time':
      return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?$/.test(value)
        ? value
        : undefined;
    case 'yearmonth':
      return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : undefined;
    case 'duration':
      return typeof value === 'string' &&
        /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/.test(value)
        ? value
        : undefined;
    default:
      return undefined;
  }
};

/**
 * Reads one wave file and runs every check that needs only the file itself (FDPG-30). The checks against the data
 * source's other files (wave id, version) are the service's. Never throws: every problem goes into the report.
 */
export const parseWavePackage = (content: Buffer | string): ParsedWavePackage => {
  const problems: WaveFileProblem[] = [];
  const unreadable = (problem: WaveFileProblem): ParsedWavePackage => ({
    readable: false,
    wave: null,
    variables: [],
    problems: [problem],
  });

  const source = (typeof content === 'string' ? content : content.toString('utf8')).replace(/^﻿/, '');
  let root: unknown;
  try {
    root = JSON.parse(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return unreadable({
      level: ProblemLevel.Error,
      code: ProblemCode.InvalidJson,
      params: { ...findJsonErrorPlace(source), detail: message },
    });
  }

  if (!isObject(root) || !Array.isArray(root.resources)) {
    return unreadable({
      level: ProblemLevel.Error,
      code: ProblemCode.NotADataPackage,
      path: isObject(root) ? 'resources' : '',
      params: { reason: 'NO_RESOURCES' },
    });
  }

  const error = (code: ProblemCode, path: string, variable?: string, params?: JsonObject) =>
    problems.push({ level: ProblemLevel.Error, code, path, variable, params });
  const warning = (code: ProblemCode, path: string, variable?: string, params?: JsonObject) =>
    problems.push({ level: ProblemLevel.Warning, code, path, variable, params });

  const unknownProperties = (object: JsonObject, known: string[], path: string, variable?: string) => {
    for (const property of Object.keys(object)) {
      if (!known.includes(property)) {
        warning(ProblemCode.UnknownProperty, path ? `${path}.${property}` : property, variable, { property });
      }
    }
  };

  unknownProperties(root, KNOWN_PROPERTIES.package, '');
  const packageMetadata = root[FDPG_METADATA];
  if (isObject(packageMetadata)) {
    unknownProperties(packageMetadata, KNOWN_PROPERTIES.packageMetadata, FDPG_METADATA);
  }

  // Every resource with an inline table schema holds variables (TMF/RKI, 10 December 2026: read every resource).
  const fields: { field: unknown; path: string; schemaMissingValues?: unknown[] }[] = [];
  const resourceExtras: JsonObject[] = [];
  root.resources.forEach((resource, r) => {
    const resourcePath = `resources[${r}]`;
    if (!isObject(resource)) {
      error(ProblemCode.NotADataPackage, resourcePath, undefined, { reason: 'RESOURCE_NOT_AN_OBJECT' });
      return;
    }
    unknownProperties(resource, KNOWN_PROPERTIES.resource, resourcePath);
    const schema = resource.schema;
    const resourceExtra = without(resource, 'schema', 'data');
    resourceExtras.push(resourceExtra);
    if (schema === undefined) {
      return;
    }
    if (!isObject(schema) || !Array.isArray(schema.fields)) {
      error(ProblemCode.NotADataPackage, `${resourcePath}.schema`, undefined, { reason: 'NO_INLINE_FIELDS' });
      return;
    }
    unknownProperties(schema, KNOWN_PROPERTIES.schema, `${resourcePath}.schema`);
    const schemaExtra = without(schema, 'fields');
    if (Object.keys(schemaExtra).length) {
      resourceExtra.schema = schemaExtra;
    }
    const schemaMissingValues = Array.isArray(schema.missingValues) ? schema.missingValues : undefined;
    schema.fields.forEach((field, f) =>
      fields.push({ field, path: `${resourcePath}.schema.fields[${f}]`, schemaMissingValues }),
    );
  });

  if (!fields.length && !problems.some((problem) => problem.level === ProblemLevel.Error)) {
    error(ProblemCode.NoVariables, 'resources');
  }

  const variables: DictionaryVariable[] = [];
  // Names compare without surrounding spaces, so " age" and "age" are the same variable; each keeps its name as given.
  const firstPathByName = new Map<string, string>();
  for (const { field, path, schemaMissingValues } of fields) {
    const variable = readField(field, path, schemaMissingValues, { error, warning, unknownProperties });
    if (!variable) {
      continue;
    }
    const firstPath = firstPathByName.get(variable.name.trim());
    if (firstPath) {
      error(ProblemCode.DuplicateName, `${path}.name`, variable.name, { firstPath: `${firstPath}.name` });
      continue;
    }
    firstPathByName.set(variable.name.trim(), path);
    variables.push(variable);
  }

  // A derived variable may name an original that is not offered (TMF/RKI, question 13): a warning only.
  variables.forEach((variable) => {
    (variable.derivedFrom ?? []).forEach((original) => {
      if (!firstPathByName.has(original.trim())) {
        warning(
          ProblemCode.DerivedFromUnknown,
          `${firstPathByName.get(variable.name.trim())}.${FDPG_METADATA}.derived_from`,
          variable.name,
          { original },
        );
      }
    });
  });

  const { name, title, version, description, [FDPG_METADATA]: metadata } = root;
  const packageExtra = without(root, 'resources', 'name', 'title', 'version', 'description', FDPG_METADATA);
  const { [WAVE_PROPERTY]: wave, ...metadataExtra } = isObject(metadata) ? metadata : ({} as JsonObject);
  if (isObject(metadata) && Object.keys(metadataExtra).length) {
    packageExtra[FDPG_METADATA] = metadataExtra;
  } else if (!isBlank(metadata) && !isObject(metadata)) {
    packageExtra[FDPG_METADATA] = metadata;
  }

  const fileVersion = text(version)?.trim();
  if (!fileVersion) {
    error(ProblemCode.NoVersion, 'version');
  }

  const extra: JsonObject = {};
  if (Object.keys(packageExtra).length) {
    extra.package = packageExtra;
  }
  if (resourceExtras.some((resource) => Object.keys(resource).length)) {
    extra.resources = resourceExtras;
  }

  return {
    readable: true,
    wave: text(wave)?.trim() || null,
    version: fileVersion,
    packageName: text(name),
    packageTitle: text(title),
    packageDescription: text(description),
    variables,
    extra: Object.keys(extra).length ? extra : undefined,
    problems,
  };
};

interface Reporters {
  error: (code: ProblemCode, path: string, variable?: string, params?: JsonObject) => void;
  warning: (code: ProblemCode, path: string, variable?: string, params?: JsonObject) => void;
  unknownProperties: (object: JsonObject, known: string[], path: string, variable?: string) => void;
}

/** One field: its checks, and the variable as the model stores it. `undefined` when it has no name. */
const readField = (
  field: unknown,
  path: string,
  schemaMissingValues: unknown[] | undefined,
  { error, warning, unknownProperties }: Reporters,
): DictionaryVariable | undefined => {
  if (!isObject(field) || typeof field.name !== 'string' || !field.name.trim()) {
    error(ProblemCode.FieldWithoutName, path);
    return undefined;
  }
  // Trimmed as the researcher's selection is trimmed, so " age" can be chosen as "age" (S11).
  const name = field.name.trim();
  unknownProperties(field, KNOWN_PROPERTIES.field, path, name);

  const { title, description, type, constraints, categories, categoriesOrdered, missingValues } = field;
  const metadata = field[FDPG_METADATA];
  const extra = without(
    field,
    'name',
    'title',
    'description',
    'type',
    'constraints',
    'categories',
    'categoriesOrdered',
    'missingValues',
    FDPG_METADATA,
  );
  // A property FDPG models but whose value it cannot use is kept as received.
  const keepUnused = (property: string, value: unknown, used: boolean) => {
    if (value !== undefined && !used) {
      extra[property] = value;
    }
  };
  keepUnused('title', title, text(title) !== undefined);
  keepUnused('description', description, text(description) !== undefined);
  keepUnused('categoriesOrdered', categoriesOrdered, typeof categoriesOrdered === 'boolean');
  keepUnused('missingValues', missingValues, Array.isArray(missingValues));

  // Type
  let typeName: string | undefined;
  if (type !== undefined) {
    if (typeof type === 'string' && (FRICTIONLESS_TYPES as readonly string[]).includes(type)) {
      typeName = type;
    } else {
      error(ProblemCode.UnknownType, `${path}.type`, name, { type });
    }
  }

  // Limits
  let minimum: unknown;
  let maximum: unknown;
  let allowedCodes: unknown[] | undefined;
  if (isObject(constraints)) {
    unknownProperties(constraints, KNOWN_PROPERTIES.constraints, `${path}.constraints`, name);
    const effectiveType = typeName ?? 'any';
    const limits: Record<string, number | string | undefined> = {};
    for (const limit of LIMIT_CONSTRAINTS) {
      if (constraints[limit] === undefined) {
        continue;
      }
      limits[limit] = TYPES_WITH_LIMITS.includes(effectiveType)
        ? limitValue(effectiveType, constraints[limit])
        : undefined;
      if (limits[limit] === undefined) {
        error(ProblemCode.LimitDoesNotFitType, `${path}.constraints.${limit}`, name, {
          limit,
          value: constraints[limit],
          type: effectiveType,
        });
      }
    }
    if (
      limits.minimum !== undefined &&
      limits.maximum !== undefined &&
      effectiveType !== 'duration' &&
      limits.minimum > limits.maximum
    ) {
      error(ProblemCode.MinimumAboveMaximum, `${path}.constraints`, name, {
        minimum: constraints.minimum,
        maximum: constraints.maximum,
      });
    }
    minimum = constraints.minimum;
    maximum = constraints.maximum;
    allowedCodes = Array.isArray(constraints.enum) ? constraints.enum : undefined;
    const constraintsExtra = without(constraints, 'minimum', 'maximum', ...(allowedCodes ? ['enum'] : []));
    if (Object.keys(constraintsExtra).length) {
      extra.constraints = constraintsExtra;
    }
  } else if (constraints !== undefined) {
    extra.constraints = constraints;
  }

  // Answer options
  let categoryList: { value: unknown; label: string }[] | undefined;
  if (categories !== undefined) {
    if (!Array.isArray(categories)) {
      error(ProblemCode.CategoryIncomplete, `${path}.categories`, name);
    } else {
      categoryList = [];
      categories.forEach((category, c) => {
        const categoryPath = `${path}.categories[${c}]`;
        if (
          !isObject(category) ||
          isBlank(category.value) ||
          typeof category.label !== 'string' ||
          !category.label.trim()
        ) {
          error(ProblemCode.CategoryIncomplete, categoryPath, name);
          return;
        }
        if (allowedCodes && !allowedCodes.some((code) => String(code) === String(category.value))) {
          error(ProblemCode.CategoryNotInEnum, `${categoryPath}.value`, name, { value: category.value });
        }
        categoryList.push(category as { value: unknown; label: string });
      });
    }
  }

  // FDPG's own properties
  let level1: string | undefined;
  let level2: string | undefined;
  let instrument: string | undefined;
  let questionnaires: string[] | undefined;
  let derivedFrom: string[] | undefined;
  const metadataPath = `${path}.${FDPG_METADATA}`;
  if (isObject(metadata)) {
    unknownProperties(metadata, KNOWN_PROPERTIES.fieldMetadata, metadataPath, name);
    const {
      subjects,
      survey_instrument,
      derived_from,
      [QUESTIONNAIRE_PROPERTY]: questionnaireValue,
      ...metadataExtra
    } = metadata;
    if (isObject(subjects)) {
      unknownProperties(subjects, KNOWN_PROPERTIES.subjects, `${metadataPath}.subjects`, name);
      level1 = text(subjects.level_1);
      level2 = text(subjects.level_2);
      const subjectsExtra = without(subjects, 'level_1', 'level_2');
      if (Object.keys(subjectsExtra).length) {
        metadataExtra.subjects = subjectsExtra;
      }
    } else if (subjects !== undefined) {
      metadataExtra.subjects = subjects;
    }
    instrument = text(survey_instrument);
    // A list of questionnaires; a single text counts as a list of one (TMF/RKI, 14 December 2026). RKI edits the
    // file by hand, so a stray space around a name is dropped: " SD" is SD.
    if (questionnaireValue !== undefined) {
      const entries = Array.isArray(questionnaireValue) ? questionnaireValue : [questionnaireValue];
      questionnaires = [...new Set(entries.map((entry) => text(entry)?.trim()).filter(Boolean))];
      // An entry that is not a name cannot be used: the value is kept as received.
      if (entries.some((entry) => !text(entry))) {
        metadataExtra[QUESTIONNAIRE_PROPERTY] = questionnaireValue;
      }
    }
    // Trimmed like the variable names they point to.
    if (Array.isArray(derived_from)) {
      derivedFrom = derived_from
        .map(text)
        .filter(Boolean)
        .map((original) => original.trim());
    } else if (text(derived_from)) {
      derivedFrom = [text(derived_from).trim()];
    }
    // An entry that is not a name cannot be used: the value is kept as received.
    if (
      derived_from !== undefined &&
      (derivedFrom?.length ?? 0) !== (Array.isArray(derived_from) ? derived_from.length : 1)
    ) {
      metadataExtra.derived_from = derived_from;
    }
    if (Object.keys(metadataExtra).length) {
      extra[FDPG_METADATA] = metadataExtra;
    }
  } else if (metadata !== undefined) {
    extra[FDPG_METADATA] = metadata;
  }
  if (!level1) {
    error(ProblemCode.NoLevel1, `${metadataPath}.subjects.level_1`, name);
  }
  if (!level2) {
    warning(ProblemCode.NoLevel2, `${metadataPath}.subjects.level_2`, name);
  }

  const titleText = text(title);
  const descriptionText = text(description);
  return {
    name,
    title: titleText,
    description: descriptionText,
    text: titleText ?? descriptionText,
    type: typeName,
    categories: categoryList,
    categoriesOrdered: typeof categoriesOrdered === 'boolean' ? categoriesOrdered : undefined,
    allowedCodes,
    minimum,
    maximum,
    missingValues: Array.isArray(missingValues) ? missingValues : schemaMissingValues,
    level1,
    level2,
    instrument,
    questionnaires: questionnaires?.length ? questionnaires : undefined,
    derivedFrom: derivedFrom?.length ? derivedFrom : undefined,
    extra: Object.keys(extra).length ? extra : undefined,
  };
};
