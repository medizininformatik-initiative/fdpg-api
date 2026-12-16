import { Expose, Type } from 'class-transformer';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { VersionDto } from 'src/shared/dto/version.dto';

export class ConfirmedStatementGetDto {
  @Expose()
  statementId: string;

  @Expose()
  @Type(() => LocalizedTextDto)
  text: LocalizedTextDto;
}

/** The statements of one chosen data source, as its form version worded them (FDPG-6). */
export class ConfirmedDataSourceStatementsGetDto {
  @Expose()
  key: string;

  @Expose()
  formVersion: number;

  @Expose()
  @Type(() => ConfirmedStatementGetDto)
  statements: ConfirmedStatementGetDto[];
}

/** The final-check statements confirmed at one hand-in (FDPG-6). Output only: the API writes it at the hand-in. */
export class FinalCheckConfirmationGetDto {
  @Expose()
  @Type(() => VersionDto)
  proposalVersion: VersionDto;

  @Expose()
  guideVersion?: number;

  @Expose()
  @Type(() => ConfirmedStatementGetDto)
  statements: ConfirmedStatementGetDto[];

  @Expose()
  @Type(() => ConfirmedDataSourceStatementsGetDto)
  dataSources?: ConfirmedDataSourceStatementsGetDto[];

  @Expose()
  confirmedAt: Date;

  @Expose()
  confirmedBy: string;
}
