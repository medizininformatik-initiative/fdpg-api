import { GuideProblemCode, GuideProblemLevel } from 'src/modules/guide/enum/guide.enum';
import { guideContentProblems } from 'src/modules/guide/guide-content.util';
import { FinalCheckStatement, GuideBlock } from 'src/modules/guide/schema/guide-version.schema';
import { FormProblemDto } from '../dto/form-definition.dto';
import { WizardPage } from '../enum/form-definition.enum';

/** What "Check for problems" says about a data source's notes (page 2) and statements (page 9), FDPG-6. */
export enum GuideTextsProblemCode {
  /** A note block, or one item of a list, has no text in either language. */
  NotesEmptyBlock = 'NOTES_EMPTY_BLOCK',
  /** A note block has its text in one language only (warning: the other language stands in). */
  NotesMissingLanguage = 'NOTES_MISSING_LANGUAGE',
  /** A picture lacks its alternative text in German or English. */
  NotesMissingAltText = 'NOTES_MISSING_ALT_TEXT',
  /** A statement has no text in either language. */
  StatementEmpty = 'STATEMENT_EMPTY',
  /** A statement has its text in one language only (error: researchers confirm it in their own language). */
  StatementMissingLanguage = 'STATEMENT_MISSING_LANGUAGE',
}

const codeOf = (code: GuideProblemCode, isStatement: boolean): GuideTextsProblemCode => {
  if (isStatement) {
    return code === GuideProblemCode.MissingLanguage
      ? GuideTextsProblemCode.StatementMissingLanguage
      : GuideTextsProblemCode.StatementEmpty;
  }
  if (code === GuideProblemCode.MissingAltText) {
    return GuideTextsProblemCode.NotesMissingAltText;
  }
  return code === GuideProblemCode.MissingLanguage
    ? GuideTextsProblemCode.NotesMissingLanguage
    : GuideTextsProblemCode.NotesEmptyBlock;
};

/**
 * The release check of a data source's notes and statements, with the same rules as the shared guide (FDPG-6): no
 * empty block, the alternative text of every picture in German and English, and every statement in both languages.
 * Both are optional, so a form without notes or statements has no problem here.
 */
export const checkGuideTexts = (form: {
  notes?: readonly GuideBlock[];
  statements?: readonly FinalCheckStatement[];
}): { errors: FormProblemDto[]; warnings: FormProblemDto[] } => {
  const errors: FormProblemDto[] = [];
  const warnings: FormProblemDto[] = [];
  for (const problem of guideContentProblems(form.notes ?? [], form.statements ?? [])) {
    const isStatement = problem.statement !== undefined;
    const params: Record<string, string | number> = {};
    if (problem.block !== undefined) params.block = problem.block;
    if (problem.item !== undefined) params.item = problem.item;
    if (problem.statement !== undefined) params.statement = problem.statement;
    if (problem.language) params.language = problem.language;
    const entry: FormProblemDto = {
      code: codeOf(problem.code, isStatement),
      page: isStatement ? WizardPage.FinalCheck : WizardPage.Guide,
      params,
    };
    (problem.level === GuideProblemLevel.Error ? errors : warnings).push(entry);
  }
  return { errors, warnings };
};
