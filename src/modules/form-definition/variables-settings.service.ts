import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FREE_TEXT_MAX_LENGTH, VARIABLE_TEXT_FIELD_ID } from './constants/variables-settings.constants';
import { VariablesFreeTextSettingsGetDto, VariablesFreeTextSettingsSaveDto } from './dto/variables-settings.dto';
import { FormDefinitionState } from './enum/form-definition.enum';
import { VariablesSettingsSource, VariableTextErrorCode } from './enum/variables-settings.enum';
import { FormDefinition, FormDefinitionDocument, VariablesSettings } from './schema/form-definition.schema';
import { normalizeBasicFields } from './utils/basic-field-rules.util';

/** The part of an application this check works on: everything it needs of the configured data-source part. */
export interface IVariableTextPart {
  key: string;
  formVersion: number;
  variableText?: string;
}

/**
 * The page-3 settings of the free-text field: the DataSourceAdmin's side on the variables page, and the
 * researcher's answer at the hand-in.
 *
 * The settings travel with the form version, so they are read from and written into the form draft and reach
 * researchers only when Admin releases that version. A data source without a draft gets one on the first save,
 * following its newest released version, so that the next release keeps the questions that version holds.
 */
@Injectable()
export class VariablesSettingsService {
  constructor(
    @InjectModel(FormDefinition.name) private readonly formModel: Model<FormDefinitionDocument>,
    private readonly dataSourceConfigService: DataSourceConfigService,
  ) {}

  /**
   * The settings the DataSourceAdmin is working on: the open draft, else the version that waits for Admin,
   * else the newest released version, else nothing.
   */
  async getSettings(rawKey: string): Promise<VariablesFreeTextSettingsGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    const { variableMethod } = await this.dataSourceConfigService.getByKey(key);

    const draft = await this.formModel.findOne({ openDraftOf: key }).lean();
    if (draft) {
      return this.toDto(key, variableMethod, draft.variables, VariablesSettingsSource.Draft, undefined, true);
    }

    const pending = await this.formModel.findOne({ dataSourceKey: key, state: FormDefinitionState.Pending }).lean();
    if (pending) {
      return this.toDto(key, variableMethod, pending.variables, VariablesSettingsSource.Pending, undefined, false);
    }

    const released = await this.findLatestReleased(key);
    if (released) {
      return this.toDto(
        key,
        variableMethod,
        released.variables,
        VariablesSettingsSource.Released,
        released.version,
        true,
      );
    }
    return this.toDto(key, variableMethod, undefined, VariablesSettingsSource.None, undefined, true);
  }

  /**
   * "Save in the draft". Settings that do not belong to the data source's method are dropped rather than
   * refused, so a method change leaves nothing behind that researchers would see.
   */
  async saveSettings(
    rawKey: string,
    dto: VariablesFreeTextSettingsSaveDto,
    user: IRequestUser,
  ): Promise<VariablesFreeTextSettingsGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    const { variableMethod } = await this.dataSourceConfigService.getByKey(key);
    const settings = this.forMethod(dto, variableMethod);

    const draft = await this.formModel.findOne({ openDraftOf: key }, { _id: 1 }).lean();
    if (!draft && (await this.formModel.exists({ dataSourceKey: key, state: FormDefinitionState.Pending }))) {
      throw new ConflictException(
        'A form version of this data source waits for Admin. These settings are part of it; wait for the ' +
          'release or the send-back.',
      );
    }

    // A new draft follows the newest released version, so that saving a setting never drops the questions and
    // basic fields researchers already answer.
    const latestReleased = draft ? undefined : await this.findLatestReleased(key);
    const saved = await this.formModel
      .findOneAndUpdate(
        { openDraftOf: key },
        {
          $set: { variables: settings, updatedBy: user.userId },
          $setOnInsert: {
            dataSourceKey: key,
            openDraftOf: key,
            state: FormDefinitionState.Draft,
            basedOnVersion: latestReleased?.version,
            // A draft started here must be releasable on its own, so it carries the standard basic fields
            // rather than none, exactly as the form editor's own save would leave them.
            basicFields: latestReleased?.basicFields ?? normalizeBasicFields([]),
            elements: latestReleased?.elements ?? [],
          },
        },
        { upsert: true, new: true, lean: true },
      )
      .exec();
    return this.toDto(key, variableMethod, saved.variables, VariablesSettingsSource.Draft, undefined, true);
  }

  /**
   * The researcher's answer, checked against the form version the application holds. The length is checked on
   * every save; at the hand-in the answer is required for Method C always, and for Method A and B when the
   * version asks for it. A refusal carries the `problems` list of the answer check, naming the free text by
   * its own field id.
   * @param handIn whether this change hands the application in
   * @returns the text to store, trimmed, or `undefined` when nothing was written
   */
  async checkText(part: IVariableTextPart, handIn: boolean): Promise<string | undefined> {
    const text = part.variableText?.trim();
    if (text && text.length > FREE_TEXT_MAX_LENGTH) {
      throw new BadRequestException({
        message: `The text on page 3 takes at most ${FREE_TEXT_MAX_LENGTH} characters`,
        problems: [
          {
            code: VariableTextErrorCode.TooLong,
            fieldId: VARIABLE_TEXT_FIELD_ID,
            params: { limit: FREE_TEXT_MAX_LENGTH },
          },
        ],
      });
    }
    if (!handIn || text) {
      return text || undefined;
    }

    const key = normalizeDataSourceKey(part.key);
    const record = await this.dataSourceConfigService.findByKey(key);
    const required =
      record?.variableMethod === VariableMethod.C || (await this.isFreeTextRequired(key, part.formVersion));
    if (required) {
      throw new BadRequestException({
        message: `Answer the text field on page 3 of ${key} before handing the application in`,
        problems: [{ code: VariableTextErrorCode.Missing, fieldId: VARIABLE_TEXT_FIELD_ID }],
      });
    }
    return undefined;
  }

  private async isFreeTextRequired(key: string, version: number): Promise<boolean> {
    const form = await this.formModel
      .findOne({ dataSourceKey: key, state: FormDefinitionState.Released, version }, { variables: 1 })
      .lean();
    return Boolean(form?.variables?.freeTextRequired);
  }

  private async findLatestReleased(key: string): Promise<FormDefinition | undefined> {
    const released = await this.formModel
      .findOne({ dataSourceKey: key, state: FormDefinitionState.Released })
      .sort({ version: -1 })
      .lean();
    return released ?? undefined;
  }

  /**
   * Method C writes the description and its answer is always required; Method A and B name the field, may give
   * it an info text (FDPG-61) and say whether it has to be answered.
   */
  private forMethod(dto: VariablesFreeTextSettingsSaveDto, method: VariableMethod): VariablesSettings {
    if (method === VariableMethod.C) {
      return { methodCDescription: this.textOrUndefined(dto.methodCDescription), freeTextRequired: true };
    }
    return {
      freeTextLabel: this.textOrUndefined(dto.freeTextLabel),
      freeTextInfo: this.textOrUndefined(dto.freeTextInfo),
      freeTextRequired: dto.freeTextRequired ?? false,
    };
  }

  private textOrUndefined(text: LocalizedTextDto | undefined): LocalizedTextDto | undefined {
    const trimmed = { de: text?.de?.trim() || undefined, en: text?.en?.trim() || undefined };
    return trimmed.de || trimmed.en ? trimmed : undefined;
  }

  private toDto(
    key: string,
    variableMethod: VariableMethod,
    settings: VariablesSettings | undefined,
    source: VariablesSettingsSource,
    version: number | undefined,
    editable: boolean,
  ): VariablesFreeTextSettingsGetDto {
    return {
      key,
      variableMethod,
      source,
      version,
      editable,
      methodCDescription: settings?.methodCDescription,
      freeTextLabel: settings?.freeTextLabel,
      freeTextInfo: variableMethod === VariableMethod.C ? undefined : settings?.freeTextInfo,
      // Method C's answer is always required, whatever a stored version holds, so every reader of this
      // DTO can trust the flag instead of checking the method again.
      freeTextRequired: variableMethod === VariableMethod.C || Boolean(settings?.freeTextRequired),
    };
  }
}
