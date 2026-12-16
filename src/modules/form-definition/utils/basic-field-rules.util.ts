import { BASIC_FIELD_CATALOGUE, IBasicField } from '../constants/basic-field-catalogue.constants';
import { BasicFieldSettingDto, FormProblemDto } from '../dto/form-definition.dto';
import { BasicFieldRequired, BasicFieldSwitch } from '../enum/form-definition.enum';

/**
 * Problem codes of the basic-field rules (FDPG-7). The web app shows them through the text key
 * `admin.formProblem_<code>`; `params.key` names the basic field.
 */
export enum BasicFieldProblemCode {
  /** The draft has no row for a catalogue field (fields added to the catalogue later excepted). */
  Missing = 'BASIC_FIELD_MISSING',
  /** An always-on field is switched off. */
  AlwaysOn = 'BASIC_FIELD_ALWAYS_ON',
  /** A field that is always required is not required. */
  RequiredAlways = 'BASIC_FIELD_REQUIRED_ALWAYS',
  /** A field that is never required is required. */
  RequiredNever = 'BASIC_FIELD_REQUIRED_NEVER',
  /** A field that depends on another is on while that one is off. */
  ParentOff = 'BASIC_FIELD_PARENT_OFF',
  /** A field that is off is marked required. */
  RequiredWhileOff = 'BASIC_FIELD_REQUIRED_WHILE_OFF',
}

type BasicFieldRow = Pick<BasicFieldSettingDto, 'key' | 'enabled' | 'required'>;

const fixedRequired = (field: IBasicField): boolean | undefined => {
  if (field.required === BasicFieldRequired.Always) {
    return true;
  }
  if (field.required === BasicFieldRequired.Never) {
    return false;
  }
  return undefined;
};

/** The row a field gets when the editor sends none: on, and required only where it is always required. */
const defaultRow = (field: IBasicField): BasicFieldRow => ({
  key: field.key,
  enabled: true,
  required: fixedRequired(field) ?? false,
});

/**
 * Applies the catalogue's rules (W-4 decision 3) to the basic-field rows of a draft and returns one row per
 * catalogue field, in catalogue order. Unknown keys must be refused before (the service does).
 *
 * - `ALWAYS_ON`: on.
 * - `ALWAYS` / `NEVER`: "Required" is fixed; `DATA_SOURCE_CHOOSES` keeps the data source's choice.
 * - `WITH_PARENT`: off while its parent is off.
 * - A field that is off is never required.
 * - A catalogue field without a row gets the default: on, required only when always required.
 */
export const normalizeBasicFields = (rows: BasicFieldRow[] = []): BasicFieldRow[] => {
  const sent = new Map(rows.map((row) => [row.key, row]));

  const firstPass = BASIC_FIELD_CATALOGUE.map((field): BasicFieldRow => {
    const row = sent.get(field.key) ?? defaultRow(field);
    const enabled = field.switch === BasicFieldSwitch.AlwaysOn ? true : row.enabled;
    const required = enabled && (fixedRequired(field) ?? row.required);
    return { key: field.key, enabled, required };
  });

  const enabledByKey = new Map(firstPass.map((row) => [row.key, row.enabled]));
  return firstPass.map((row, index) => {
    const field = BASIC_FIELD_CATALOGUE[index];
    if (field.switch === BasicFieldSwitch.WithParent && !enabledByKey.get(field.parent)) {
      return { ...row, enabled: false, required: false };
    }
    return row;
  });
};

/**
 * Checks stored basic-field rows against the catalogue's rules, for "Check for problems". A draft saved
 * through `saveDraft` passes; the check catches drafts stored before the rules existed or changed by hand.
 * Every finding is an error, because a release must not freeze a form that breaks the rules.
 */
export const checkBasicFields = (rows: BasicFieldRow[] = []): FormProblemDto[] => {
  const problems: FormProblemDto[] = [];
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const problem = (code: BasicFieldProblemCode, field: IBasicField) =>
    problems.push({ code, page: field.page, params: { key: field.key } });

  for (const field of BASIC_FIELD_CATALOGUE) {
    const row = byKey.get(field.key);
    if (!row) {
      // A field added to the catalogue later takes its default row (on, not required), which breaks no rule.
      if (!field.addedLater) {
        problem(BasicFieldProblemCode.Missing, field);
      }
      continue;
    }

    if (field.switch === BasicFieldSwitch.AlwaysOn && !row.enabled) {
      problem(BasicFieldProblemCode.AlwaysOn, field);
      continue;
    }

    if (field.switch === BasicFieldSwitch.WithParent && row.enabled && !byKey.get(field.parent)?.enabled) {
      problem(BasicFieldProblemCode.ParentOff, field);
    }

    if (!row.enabled) {
      if (row.required) {
        problem(BasicFieldProblemCode.RequiredWhileOff, field);
      }
      continue;
    }

    if (field.required === BasicFieldRequired.Always && !row.required) {
      problem(BasicFieldProblemCode.RequiredAlways, field);
    }
    if (field.required === BasicFieldRequired.Never && row.required) {
      problem(BasicFieldProblemCode.RequiredNever, field);
    }
  }

  return problems;
};
