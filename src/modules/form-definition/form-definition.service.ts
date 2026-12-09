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

/**
 * Drafts and versions of a configured data source's application form (FDPG-7).
 *
 * Skeleton of 9 December 2026: stores the draft, keeps field identity and answers "Check for problems"
 * with no problems yet. The switch rules, the element rules and the release belong to FDPG-7, FDPG-9,
 * FDPG-10 and the minimal release.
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
   * Creates the draft or replaces its content. A new draft records the newest released version it follows.
   * Answers 404 when the key has no data-source record: a form belongs to a data source the Admin has created (F1).
   */
  async saveDraft(rawKey: string, dto: FormDraftSaveDto, user: IRequestUser): Promise<FormDefinitionGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    await this.dataSourceConfigService.getByKey(key);
    this.checkBasicFieldKeys(dto);
    const elements = this.withIdentity(dto.elements ?? []);

    const latestReleased = await this.formModel
      .findOne({ dataSourceKey: key, state: FormDefinitionState.Released })
      .sort({ version: -1 })
      .select({ version: 1 })
      .lean();

    const saved = await this.formModel
      .findOneAndUpdate(
        { openDraftOf: key },
        {
          $set: {
            basicFields: dto.basicFields,
            elements,
            variables: dto.variables ?? {},
            updatedBy: user.userId,
          },
          $setOnInsert: {
            dataSourceKey: key,
            openDraftOf: key,
            state: FormDefinitionState.Draft,
            basedOnVersion: latestReleased?.version,
          },
        },
        { upsert: true, new: true, lean: true },
      )
      .exec();
    return this.toDto(saved);
  }

  /** "Check for problems" (FDPG-13). Errors block "Request release"; warnings do not. */
  async validateDraft(rawKey: string): Promise<FormValidationResultDto> {
    await this.getDraft(rawKey);
    return { errors: [], warnings: [] };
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

  /** Gives every new element and option its id and keeps the ids already given. */
  private withIdentity(elements: FormElementDto[]): FormElement[] {
    const fieldIds = new Set<string>();
    return elements.map((element) => {
      const fieldId = element.fieldId ?? randomUUID();
      if (fieldIds.has(fieldId)) {
        throw new BadRequestException(`Field ${fieldId} appears twice`);
      }
      fieldIds.add(fieldId);

      const optionIds = new Set<string>();
      const options = element.options?.map((option) => {
        const optionId = option.optionId ?? randomUUID();
        if (optionIds.has(optionId)) {
          throw new BadRequestException(`Option ${optionId} appears twice in field ${fieldId}`);
        }
        optionIds.add(optionId);
        return { optionId, label: option.label };
      });

      return {
        fieldId,
        page: element.page,
        order: element.order,
        type: element.type,
        label: element.label,
        help: element.help,
        example: element.example,
        required: element.required ?? false,
        options,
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
      changeNote: form.changeNote,
      updatedAt: form.updatedAt,
    };
  }
}
