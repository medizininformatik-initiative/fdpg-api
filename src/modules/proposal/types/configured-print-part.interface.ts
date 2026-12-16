import type { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import type {
  BasicFieldSettingDto,
  FormElementDto,
  VariablesSettingsDto,
} from 'src/modules/form-definition/dto/form-definition.dto';
import type { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';

/**
 * One configured data source's part as the PDF's print page reads it (review finding B4), sent with the
 * application as `printConfiguredParts`. The web app's print page has the same shape
 * (`fdpg-webapp/src/types/configured-print-part.types.ts`).
 */
export interface IConfiguredPrintPart {
  key: string;
  formVersion: number;
  shortName?: string;
  name?: LocalizedTextDto;
  variableMethod?: VariableMethod;
  /** The released form version the application holds; absent when it could not be read. */
  form?: {
    basicFields: BasicFieldSettingDto[];
    elements: FormElementDto[];
    variables?: VariablesSettingsDto;
  };
  /** Method A: the name of the marked file, when one is uploaded. */
  variableFileName?: string;
  /**
   * FDPG-26: the data holders the researcher chose, by name, for a data source with more than one data holder.
   * `all` stands for "All data holders", the default; otherwise `names` lists the chosen ones (the id stands in
   * for a data holder whose name is not found). Absent for a data source with one data holder.
   */
  dataHolderChoice?: { all: boolean; names: LocalizedTextDto[] };
}
