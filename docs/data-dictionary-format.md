# Data dictionary format for Method B data sources

> **Provisional.** This format is not final. The pilot data source's file is still changing, and TMF
> has not approved the format under NF-A5. Until TMF approves it, any part of it may change.

A data source with variable method B (a data dictionary) describes its variables in one file per
survey wave. Its DataSourceAdmin uploads the files on `/ds/variables`. The API checks each file,
stores its variables and shows a check report. Admin releases a file in the release queue. Once a
file is released, researchers choose variables from it on page 3 of their application.

Every Method B data source uses the same format, the same checks and the same page 3. Adding a new
one needs no code change: Admin creates the data source with Method B, its DataSourceAdmin uploads
its files, and Admin releases them.

The code that reads the format is in `src/modules/data-dictionary/import/`. The names of FDPG's own
properties are defined in one file, `data-package.format.ts`.

## The file

- One JSON file, UTF-8, at most 15 MB.
- The file is one [Frictionless Data Package, version 2](https://datapackage.org/standard/data-package/).
- The variables are the fields of the table schemas of its resources. The API reads every resource
  that has an inline `schema.fields` list. A resource without a schema is skipped.
- FDPG's own properties sit in an object called `metadata_fdpg`, on the package and on each field.

### Package properties

| Property                       | Required | Meaning                                                                                                                                                                                   |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                      | Yes      | The file version, for example `"1.0"`. An application stores the wave and the file version it used, so a file without a version is refused. A wave cannot release the same version twice. |
| `metadata_fdpg.wave`           | No       | The wave the file describes, for example `"2024"`. Leave it out for a data source without waves. A data source has a wave in all its files or in none.                                    |
| `name`, `title`, `description` | No       | Shown with the file.                                                                                                                                                                      |
| `resources`                    | Yes      | The resources, each with `schema.fields`.                                                                                                                                                 |

### Field properties

| Property                                     | Required | Meaning                                                                                                                                                                        |
| -------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`                                       | Yes      | The variable name, unique in the file. The same name in two waves stands for the same variable with the same answer codes.                                                     |
| `title`, `description`                       | No       | The variable's text. Researchers see `title` if the field has one, otherwise `description`. FDPG never translates these texts.                                                 |
| `type`                                       | No       | A Frictionless type, for example `string`, `integer`, `number`, `date`. Answer codes are `string`, also when they are numbers. Without a type the field is `any`.              |
| `categories`                                 | No       | The answer options, a list of `{ "value": …, "label": "…" }`. Each needs a value and a label.                                                                                  |
| `categoriesOrdered`                          | No       | `false` for nominal options, `true` for ordinal ones.                                                                                                                          |
| `constraints.enum`                           | No       | The allowed codes. Each category value must be one of them.                                                                                                                    |
| `constraints.minimum`, `constraints.maximum` | No       | Limits that fit the field's type.                                                                                                                                              |
| `missingValues`                              | No       | The codes that count as missing: plain values, or `{ "value": …, "label": "…" }` pairs. Both forms are kept as given; a schema-level list applies to fields without their own. |
| `metadata_fdpg.subjects.level_1`             | Yes      | The chapter: the first level of the variable list.                                                                                                                             |
| `metadata_fdpg.subjects.level_2`             | No       | The topic: the second and last level of the list. A field without it gets a warning.                                                                                           |
| `metadata_fdpg.survey_instrument`            | No       | The research instrument, for example `"GAD-7"`.                                                                                                                                |
| `metadata_fdpg.questionnaire`                | No       | The questionnaires the variable belongs to, as a list such as `["A"]`. A single text counts as a list of one. Page 3 offers each questionnaire as a filter.                    |
| `metadata_fdpg.derived_from`                 | No       | The variable or variables this one is derived from: a name or a list of names.                                                                                                 |

FDPG keeps every other property as received. An unknown property gets a warning, not an error.

### Example

```json
{
  "name": "example-panel-2024",
  "title": "Example panel, wave 2024",
  "version": "1.0",
  "metadata_fdpg": { "wave": "2024" },
  "resources": [
    {
      "name": "example-panel-2024",
      "schema": {
        "fields": [
          {
            "name": "sex",
            "type": "string",
            "description": "Geschlecht",
            "categories": [
              { "value": "1", "label": "männlich" },
              { "value": "2", "label": "weiblich" }
            ],
            "categoriesOrdered": false,
            "constraints": { "enum": ["1", "2"] },
            "missingValues": ["", "-97"],
            "metadata_fdpg": {
              "subjects": { "level_1": "Alter und Geschlecht", "level_2": "Geschlecht" },
              "questionnaire": ["A", "B", "C", "D", "SD"]
            }
          }
        ]
      }
    }
  ]
}
```

## The check

The API checks each file when it is uploaded and stores the result as the check report. An error
blocks "Request release"; a warning does not.

| Code                       | Level   | When                                                                                         |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `INVALID_JSON`             | Error   | The file is not valid JSON. The report names the line and column.                            |
| `NOT_A_DATA_PACKAGE`       | Error   | There is no `resources` list, a resource is not an object, or a schema has no `fields` list. |
| `NO_VARIABLES`             | Error   | No resource has a field.                                                                     |
| `FIELD_WITHOUT_NAME`       | Error   | A field has no name.                                                                         |
| `NO_VERSION`               | Error   | The package has no `version`.                                                                |
| `VERSION_ALREADY_RELEASED` | Error   | This version of this wave is already released.                                               |
| `WAVE_ID_MISMATCH`         | Error   | The file has a wave while the data source's other files have none, or the other way round.   |
| `DUPLICATE_NAME`           | Error   | Two fields have the same name (surrounding spaces ignored).                                  |
| `UNKNOWN_TYPE`             | Error   | `type` is not a Frictionless type.                                                           |
| `LIMIT_DOES_NOT_FIT_TYPE`  | Error   | A limit does not fit the field's type.                                                       |
| `MINIMUM_ABOVE_MAXIMUM`    | Error   | `minimum` is above `maximum`.                                                                |
| `CATEGORY_INCOMPLETE`      | Error   | A category has no value or no label.                                                         |
| `CATEGORY_NOT_IN_ENUM`     | Error   | A category value is not in `constraints.enum`.                                               |
| `NO_LEVEL_1`               | Error   | A field has no `metadata_fdpg.subjects.level_1`.                                             |
| `NO_LEVEL_2`               | Warning | A field has no `metadata_fdpg.subjects.level_2`.                                             |
| `DERIVED_FROM_UNKNOWN`     | Warning | `derived_from` names a variable that is not in the file.                                     |
| `UNKNOWN_PROPERTY`         | Warning | A property FDPG does not use.                                                                |

The API does not decide from a code's number that it means "missing": it keeps `categories` and
`missingValues` exactly as the file gives them. A numeric field without limits and a missing value
without a label are not reported.

## The questionnaire every participant answered

Page 3 warns a researcher when the chosen variables of one wave come from questionnaires that not
every participant answered: when the chosen variables share no questionnaire. Variables that list
no questionnaire are left out of this rule.

If one questionnaire of a data source was answered by every participant, Admin enters its name on
the data source's registry page ("Questionnaire answered by everyone"). Variables that list it are
then left out of the rule as well. For the RKI Panel this is `SD`. The setting belongs to the data
source, not to the file, and only a Method B data source has it.

## Routes

| Route                                                                                                             | Who                                      | What                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`, `POST /api/v1/data-source-configs/{key}/wave-files`, `GET`, `DELETE …/{id}`, `POST …/{id}/release-request` | The data source's DataSourceAdmin, Admin | Upload, check report, discard, request release                                                                                            |
| `GET /api/v1/offered-data-sources/{key}/dictionary`                                                               | Every application role                   | The current release of each wave, without variables, and the questionnaire every participant answered                                     |
| `GET /api/v1/offered-data-sources/{key}/dictionary/{fileId}`                                                      | Every application role                   | One released file with its variables; also a file a later release replaced, because an application keeps the file version it started with |

An application stores its choice per wave in `configuredDataSources[].waveSelections`: the file id,
the wave, the file version and the variable names. The API refuses a file that is not released, a
second selection of the same wave, and a name the file does not hold. At hand-in it refuses an
application without variables, or with a chosen wave that has none.
