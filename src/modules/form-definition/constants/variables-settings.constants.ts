import { FormElementType } from '../enum/form-definition.enum';
import { TEXT_LIMITS } from './element-limits.constants';

/**
 * The free-text field of page 3 follows the rules of a long-text question, so the answer takes the same
 * number of characters as one.
 */
export const FREE_TEXT_MAX_LENGTH = TEXT_LIMITS[FormElementType.LongText].default;

/** The description a Method C data source writes above the free-text field, per language. */
export const METHOD_C_DESCRIPTION_MAX_LENGTH = 5000;

/**
 * The free text of page 3 is not a form element, so a refusal names it by this fixed id. It lets one list of
 * problems cover the whole page: the questions of the form version and the free text beside them.
 */
export const VARIABLE_TEXT_FIELD_ID = 'variableText';
