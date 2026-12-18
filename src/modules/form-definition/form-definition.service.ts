import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { DataSourceConfigService } from '../data-source-config/service/data-source-config.service';
import { BASIC_FIELD_CATALOGUE, BASIC_FIELD_KEYS } from './constants/basic-field-catalogue.constants';
import {
  BasicFieldDto,
  FormDefinitionGetDto,
  FormDraftSaveDto,
  FormElementDto,
  FormValidationResultDto,
} from './dto/form-definition.dto';
import { FormDefinitionState } from './enum/form-definition.enum';
import { FormDefinition, FormDefinitionDocument, FormElement } from './schema/form-definition.schema';
import { checkAnswers, ConfiguredAnswers, IAnswerCheckOptions, withoutUnfitAnswers } from './utils/answer-rules.util';
import { checkRequiredBasicFields } from './utils/basic-field-answers.util';
import { checkBasicFields, normalizeBasicFields } from './utils/basic-field-rules.util';
import { checkConditions, withoutHiddenAnswers } from './utils/condition-rules.util';
import { checkElementTypes, normalizeElementType } from './utils/element-type-rules.util';
import { checkOwnQuestions, orderElements } from './utils/own-question-rules.util';
import { checkTypeOfUse, inSentOrder, isTypeOfUse, withTypeOfUse } from './utils/type-of-use.util';
import { checkGuideTexts } from './utils/guide-texts-rules.util';
import { guideBlocksDto, guideStatementsDto } from '../guide/guide-content.util';

/** The field and option ids a data source's earlier drafts and versions gave out (field identity). */
interface IKnownIdentities {
  fieldIds: Set<string>;
  optionIdsByField: Map<string, Set<string>>;
  /**
   * Fields a released version contains, or one that waits for Admin's release and may become one at any time.
   * A draft may retire them but never leave them out (FDPG-9).
   */
  releasedFieldIds: Set<string>;
  /** The type each of those fields has there. Answers were given to it, so it never changes (S11). */
  releasedTypeByField: Map<string, FormElement['type']>;
  /** The "Type of use" question of the open draft, else of the newest version that has one (FDPG-7). */
  typeOfUse?: FormElement;
}

/**
 * Drafts and versions of a configured data source's application form (FDPG-7).
 *
 * Skeleton of 9 December 2026: stores the draft and keeps field identity. FDPG-7 adds the basic-field rules,
 * FDPG-9 the order and retiring of own questions and their checks, FDPG-10 the element-type rules (with the
 * example texts of FDPG-23). The release (minimal release) follows.
 */
@Injectable()
export class FormDefinitionService {
  constructor(
    @InjectModel(FormDefinition.name) private readonly formModel: Model<FormDefinitionDocument>,
    private readonly dataSourceConfigService: DataSourceConfigService,
  ) {}

  getBasicFields(): BasicFieldDto[] {
    return BASIC_FIELD_CATALOGUE.map((field) => ({
      key: field.key,
      d2: field.d2,
      page: field.page,
      switch: field.switch,
      required: field.required,
      parent: field.parent,
      researcherPage: field.researcherPage,
    }));
  }

  async getDraft(rawKey: string): Promise<FormDefinitionGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    const draft = await this.formModel.findOne({ openDraftOf: key }).lean();
    if (!draft) {
      throw new NotFoundException(`Data source ${key} has no draft`);
    }
    return this.toDto(draft);
  }

  /**
   * One released version of the data source's form (FDPG-7). An application keeps the version it started
   * with, so this is what its wizard and details pages show. Pending and sent-back versions are not released.
   */
  async getReleasedVersion(rawKey: string, version: number): Promise<FormDefinitionGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    const form = await this.formModel
      .findOne({ dataSourceKey: key, state: FormDefinitionState.Released, version })
      .lean();
    if (!form) {
      throw new NotFoundException(`Data source ${key} has no released form version ${version}`);
    }
    return this.toDto(form);
  }

  /**
   * The forms "Preview as researcher" offers (FDPG-17): the version researchers see now, the one waiting for
   * Admin and the open draft, in this order and only those that exist. A sent-back version is the open draft again.
   */
  async getPreviewForms(rawKey: string): Promise<FormDefinitionGetDto[]> {
    const key = normalizeDataSourceKey(rawKey);
    const forms = await Promise.all([
      this.formModel.findOne({ dataSourceKey: key, state: FormDefinitionState.Released }).sort({ version: -1 }).lean(),
      this.formModel.findOne({ dataSourceKey: key, state: FormDefinitionState.Pending }).lean(),
      this.formModel.findOne({ openDraftOf: key }).lean(),
    ]);
    return forms.filter((form) => form !== null).map((form) => this.toDto(form));
  }

  /**
   * Checks the answers of an application's configured data-source part against the form version it holds
   * (FDPG-7, FDPG-10, NF-A18). A saved application may leave questions empty; at hand-in every required
   * question must be answered. Answers that do not fit the form are refused with their problems.
   * At hand-in the answers of hidden follow-up questions are dropped first (FDPG-11), and the basic fields the
   * data source made required must be filled in the application (`options.application`, FDPG-7).
   *
   * @returns the answers to store: unchanged on a save, without the hidden ones at hand-in, and for a duplicate
   *   (`options.dropUnfit`) without those this version no longer takes
   */
  async checkConfiguredAnswers(
    part: { key: string; formVersion: number; answers?: ConfiguredAnswers },
    options: IAnswerCheckOptions = {},
  ): Promise<ConfiguredAnswers> {
    const form = await this.getReleasedVersion(part.key, part.formVersion);
    let answers = part.answers ?? {};
    if (options.dropUnfit) {
      answers = withoutUnfitAnswers(form.elements, answers);
    }
    if (options.requireComplete) {
      answers = withoutHiddenAnswers(form.elements, answers);
    }
    const problems = checkAnswers(form.elements, answers, options);
    if (options.requireComplete && options.application) {
      problems.push(...checkRequiredBasicFields(form.basicFields, options.application));
    }
    if (problems.length > 0) {
      throw new BadRequestException({
        message: `The answers for ${form.dataSourceKey} do not fit its form version ${form.version}`,
        problems,
      });
    }
    return answers;
  }

  /**
   * Creates the draft or replaces its content. A new draft records the newest released version it follows and
   * takes that version's page-3 settings. Answers 404 when the key has no data-source record: a form belongs to a
   * data source the Admin has created (F1).
   *
   * The page-3 settings are never written here, even when the body carries them: only `/ds/variables` changes
   * them, with its own checks. An editor tab left open would otherwise write old settings back with every save.
   */
  async saveDraft(rawKey: string, dto: FormDraftSaveDto, user: IRequestUser): Promise<FormDefinitionGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    await this.dataSourceConfigService.getByKey(key);
    this.checkBasicFieldKeys(dto);
    const known = await this.knownIdentities(key);
    const sent = withTypeOfUse(dto.elements ?? [], known.typeOfUse);
    const elements = orderElements(this.withIdentity(sent.map(normalizeElementType), known));
    this.checkReleasedFieldsKept(elements, known);
    const basicFields = normalizeBasicFields(dto.basicFields);

    const latestReleased = await this.formModel
      .findOne({ dataSourceKey: key, state: FormDefinitionState.Released })
      .sort({ version: -1 })
      .select({ version: 1, variables: 1, notes: 1, statements: 1 })
      .lean();

    const saved = await this.formModel
      .findOneAndUpdate(
        { openDraftOf: key },
        {
          $set: {
            basicFields,
            elements,
            updatedBy: user.userId,
          },
          $setOnInsert: {
            dataSourceKey: key,
            openDraftOf: key,
            state: FormDefinitionState.Draft,
            basedOnVersion: latestReleased?.version,
            ...(latestReleased?.variables ? { variables: latestReleased.variables } : {}),
            // FDPG-6: a new draft starts with the notes and statements researchers see now.
            ...(latestReleased?.notes ? { notes: latestReleased.notes } : {}),
            ...(latestReleased?.statements ? { statements: latestReleased.statements } : {}),
          },
        },
        { upsert: true, new: true, lean: true },
      )
      .exec();
    const draft = this.toDto(saved);
    return { ...draft, elements: inSentOrder(draft.elements, orderElements(dto.elements ?? [])) };
  }

  /** "Check for problems" (FDPG-13). Errors block "Request release"; warnings do not. */
  async validateDraft(rawKey: string): Promise<FormValidationResultDto> {
    const draft = await this.getDraft(rawKey);
    const ownQuestions = checkOwnQuestions(draft.elements, draft.basicFields, draft.basedOnVersion != null);
    const elementTypes = checkElementTypes(draft.elements);
    const guideTexts = checkGuideTexts(draft);
    return {
      errors: [
        ...checkBasicFields(draft.basicFields),
        ...checkTypeOfUse(draft.elements, draft.basicFields),
        ...ownQuestions.errors,
        ...elementTypes.errors,
        ...checkConditions(draft.elements),
        ...guideTexts.errors,
      ],
      warnings: [...ownQuestions.warnings, ...elementTypes.warnings, ...guideTexts.warnings],
    };
  }

  /**
   * A question researchers saw in a released version is never deleted: "Remove from the next version"
   * retires it (FA-14). A draft that leaves such a question out is refused.
   */
  private checkReleasedFieldsKept(elements: FormElement[], known: IKnownIdentities): void {
    const kept = new Set(elements.map((element) => element.fieldId));
    const dropped = [...known.releasedFieldIds].filter((fieldId) => !kept.has(fieldId));
    if (dropped.length > 0) {
      throw new BadRequestException(
        `Field ${dropped.join(', ')} is part of a released or waiting version; retire it instead of removing it`,
      );
    }
  }

  /**
   * Every field and option id the data source's drafts and versions hold. A save may keep these ids and
   * get new ones from the API; it may not bring an id of its own (INTERFACES section 4).
   */
  private async knownIdentities(key: string): Promise<IKnownIdentities> {
    const forms = await this.formModel
      .find({ dataSourceKey: key })
      .select({
        state: 1,
        openDraftOf: 1,
        updatedAt: 1,
        'elements.fieldId': 1,
        'elements.basicField': 1,
        'elements.type': 1,
        'elements.help': 1,
        'elements.options': 1,
      })
      .lean();

    const known: IKnownIdentities = {
      fieldIds: new Set(),
      optionIdsByField: new Map(),
      releasedFieldIds: new Set(),
      releasedTypeByField: new Map(),
    };
    for (const form of forms) {
      for (const element of form.elements ?? []) {
        known.fieldIds.add(element.fieldId);
        if (form.state === FormDefinitionState.Released || form.state === FormDefinitionState.Pending) {
          known.releasedFieldIds.add(element.fieldId);
          known.releasedTypeByField.set(element.fieldId, element.type);
        }
        const optionIds = known.optionIdsByField.get(element.fieldId) ?? new Set<string>();
        (element.options ?? []).forEach((option) => optionIds.add(option.optionId));
        known.optionIdsByField.set(element.fieldId, optionIds);
      }
    }
    known.typeOfUse = [...forms]
      .sort(
        (a, b) =>
          Number(Boolean(b.openDraftOf)) - Number(Boolean(a.openDraftOf)) ||
          Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0),
      )
      .flatMap((form) => form.elements ?? [])
      .find(isTypeOfUse);
    return known;
  }

  private checkBasicFieldKeys(dto: FormDraftSaveDto): void {
    const seen = new Set<string>();
    for (const row of dto.basicFields ?? []) {
      if (!BASIC_FIELD_KEYS.has(row.key)) {
        throw new BadRequestException(`Unknown basic field ${row.key}`);
      }
      if (seen.has(row.key)) {
        throw new BadRequestException(`Basic field ${row.key} appears twice`);
      }
      seen.add(row.key);
    }
  }

  /**
   * Gives every new element and option its id and keeps the ids already given. An id the data source
   * never gave out is refused, so a client cannot invent or copy one.
   */
  private withIdentity(elements: FormElementDto[], known: IKnownIdentities): FormElement[] {
    const fieldIds = new Set<string>();
    return elements.map((element) => {
      if (element.fieldId && !known.fieldIds.has(element.fieldId)) {
        throw new BadRequestException(`Field ${element.fieldId} is not a field of this data source`);
      }
      const fieldId = element.fieldId ?? randomUUID();
      if (fieldIds.has(fieldId)) {
        throw new BadRequestException(`Field ${fieldId} appears twice`);
      }
      fieldIds.add(fieldId);
      // The "Type of use" question is left out: the server sets its type itself.
      const releasedType = known.releasedTypeByField.get(fieldId);
      if (releasedType && releasedType !== element.type && !isTypeOfUse(element)) {
        throw new BadRequestException(
          `Field ${fieldId} is part of a released or waiting version as ${releasedType}; its type cannot change. ` +
            'Retire it and add a new question instead.',
        );
      }

      const knownOptionIds = known.optionIdsByField.get(fieldId) ?? new Set<string>();
      const optionIds = new Set<string>();
      const options = element.options?.map((option) => {
        if (option.optionId && !knownOptionIds.has(option.optionId)) {
          throw new BadRequestException(`Option ${option.optionId} is not an option of field ${fieldId}`);
        }
        const optionId = option.optionId ?? randomUUID();
        if (optionIds.has(optionId)) {
          throw new BadRequestException(`Option ${optionId} appears twice in field ${fieldId}`);
        }
        optionIds.add(optionId);
        return {
          optionId,
          label: option.label,
          ...(option.specify ? { specify: true } : {}),
          ...(option.help ? { help: option.help } : {}),
        };
      });

      return {
        fieldId,
        basicField: element.basicField,
        page: element.page,
        order: element.order,
        type: element.type,
        label: element.label,
        help: element.help,
        text: element.text,
        example: element.example,
        maxLength: element.maxLength,
        required: element.required ?? false,
        options,
        condition: element.condition
          ? { fieldId: element.condition.fieldId, optionIds: [...new Set(element.condition.optionIds ?? [])] }
          : undefined,
        groupId: element.groupId,
        format: element.format,
        width: element.width,
        emphasis: element.emphasis,
        retired: element.retired ?? false,
      };
    });
  }

  private toDto(form: FormDefinition): FormDefinitionGetDto {
    return {
      _id: String(form._id),
      dataSourceKey: form.dataSourceKey,
      state: form.state,
      version: form.version,
      basedOnVersion: form.basedOnVersion,
      basicFields: form.basicFields ?? [],
      elements: form.elements ?? [],
      variables: form.variables ?? {},
      notes: guideBlocksDto(form.notes ?? []),
      statements: guideStatementsDto(form.statements ?? []),
      changeNote: form.changeNote,
      updatedAt: form.updatedAt,
    };
  }
}
