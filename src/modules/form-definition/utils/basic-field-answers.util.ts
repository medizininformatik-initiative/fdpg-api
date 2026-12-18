import { BASIC_FIELD_CATALOGUE, IBasicField } from '../constants/basic-field-catalogue.constants';
import { BasicFieldSettingDto, FormProblemDto } from '../dto/form-definition.dto';

/** A basic field the data source made required is empty at hand-in (FDPG-7). Web app text key: `proposal.answerProblem_<code>`. */
export const BASIC_FIELD_REQUIRED = 'BASIC_FIELD_REQUIRED';

const valueAt = (source: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>((value, key) => (value && typeof value === 'object' ? value[key] : undefined), source);

/** A text with characters, a list with one filled entry, or an object with one filled value. */
const hasContent = (value: unknown): boolean => {
  if (typeof value === 'string') {
    return value.trim() !== '';
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some(hasContent);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).some(hasContent);
  }
  return false;
};

/**
 * The basic fields a configured data source switched on and made required, checked in today's storage of the
 * application at hand-in (FDPG-7, NF-A18). A field the catalogue keeps without `storage` is not checked here:
 * type of use is a required question of the form itself, and today's validation covers the project details.
 *
 * @param settings the basic-field rows of the form version the application holds
 * @param application the application as it will be stored
 */
export const checkRequiredBasicFields = (
  settings: Pick<BasicFieldSettingDto, 'key' | 'enabled' | 'required'>[] = [],
  application: unknown,
  catalogue: readonly IBasicField[] = BASIC_FIELD_CATALOGUE,
): FormProblemDto[] => {
  const byKey = new Map(catalogue.map((field) => [field.key, field]));
  const problems: FormProblemDto[] = [];
  for (const setting of settings) {
    const field = byKey.get(setting.key);
    if (!setting.enabled || !setting.required || !field?.storage) {
      continue;
    }
    if (!hasContent(valueAt(application, field.storage))) {
      problems.push({ code: BASIC_FIELD_REQUIRED, page: field.page, params: { key: field.key } });
    }
  }
  return problems;
};
