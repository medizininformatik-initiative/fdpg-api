/**
 * The accepted structure of a Method B wave file: one Frictionless Data Package (v2) per wave, with FDPG's own
 * properties under `metadata_fdpg`, as the RKI Panel's example file of 10 December 2026 has them.
 *
 * PROVISIONAL (FDPG-31): the pilot file is not final and TMF has not approved this format. RKI confirmed the names
 * of the wave id and of the questionnaire on 14 December 2026; they are defined here and nowhere else.
 */

/** FDPG's own object, on the package and on each field. */
export const FDPG_METADATA = 'metadata_fdpg';

/** The wave id, on the package's `metadata_fdpg`, for example `"2024"` (TMF/RKI, 14 December 2026). */
export const WAVE_PROPERTY = 'wave';

/**
 * The questionnaires of a variable, on the field's `metadata_fdpg`: a list such as `["A"]`, or a single text read as
 * a list of one. The RKI Panel's core variables list all five, `["A", "B", "C", "D", "SD"]` (TMF/RKI, 14 December 2026).
 */
export const QUESTIONNAIRE_PROPERTY = 'questionnaire';

/** The field types Frictionless Data Package v2 knows. A field without `type` is `any`. */
export const FRICTIONLESS_TYPES = [
  'string',
  'number',
  'integer',
  'boolean',
  'object',
  'array',
  'list',
  'datetime',
  'date',
  'time',
  'year',
  'yearmonth',
  'duration',
  'geopoint',
  'geojson',
  'any',
] as const;

/** The types `minimum` and `maximum` can apply to. */
export const TYPES_WITH_LIMITS = ['integer', 'number', 'date', 'time', 'datetime', 'year', 'yearmonth', 'duration'];

/** Constraints that hold a limit of the field's type. */
export const LIMIT_CONSTRAINTS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'];

/**
 * Properties FDPG knows, per place in the file: the Frictionless v2 properties and RKI's own. Any other property is
 * kept as received and reported as a warning ("not used").
 */
export const KNOWN_PROPERTIES = {
  package: [
    '$schema',
    'profile',
    'name',
    'id',
    'title',
    'description',
    'homepage',
    'image',
    'version',
    'created',
    'keywords',
    'contributors',
    'licenses',
    'sources',
    'resources',
    FDPG_METADATA,
  ],
  packageMetadata: [WAVE_PROPERTY],
  resource: [
    '$schema',
    'profile',
    'name',
    'path',
    'data',
    'type',
    'title',
    'description',
    'homepage',
    'format',
    'mediatype',
    'encoding',
    'bytes',
    'hash',
    'sources',
    'licenses',
    'dialect',
    'schema',
  ],
  schema: ['$schema', 'profile', 'fields', 'fieldsMatch', 'missingValues', 'primaryKey', 'uniqueKeys', 'foreignKeys'],
  field: [
    'name',
    'title',
    'description',
    'example',
    'type',
    'format',
    'rdfType',
    'constraints',
    'missingValues',
    'categories',
    'categoriesOrdered',
    'trueValues',
    'falseValues',
    'bareNumber',
    'groupChar',
    'decimalChar',
    'itemType',
    'itemKeys',
    'delimiter',
    FDPG_METADATA,
  ],
  constraints: [
    'required',
    'unique',
    'minLength',
    'maxLength',
    'minimum',
    'maximum',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'jsonSchema',
    'pattern',
    'enum',
  ],
  fieldMetadata: ['subjects', 'survey_instrument', 'derived_from', QUESTIONNAIRE_PROPERTY],
  subjects: ['level_1', 'level_2'],
};
