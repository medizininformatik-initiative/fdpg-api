import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsMongoId, IsString, MaxLength } from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { DataHolderSource } from 'src/modules/data-holder/schema/data-holder.schema';
import {
  DataSourceChangeAction,
  ReadinessItem,
  ReadinessState,
  WithdrawnChoice,
} from '../enum/data-source-config.enum';

/** The most data holders one call adds, and the most people one call maps to a data holder. */
export const MAX_HOLDERS_PER_CALL = 200;
export const MAX_PEOPLE_PER_HOLDER = 500;

/** An account "Assign people" offers: role DataSourceMember and the data source's key in assignedDataSources. */
export class HolderPersonDto {
  @ApiProperty({ description: 'Keycloak account id' })
  id: string;

  @ApiProperty()
  username: string;

  @ApiPropertyOptional()
  firstName?: string;

  @ApiPropertyOptional()
  lastName?: string;

  @ApiPropertyOptional()
  email?: string;

  @ApiProperty({
    description:
      'False when the account was mapped earlier but no longer has the role DataSourceMember with the key: the ' +
      'mapping stays until someone changes it',
  })
  hasAccess: boolean;
}

/** One data holder of a data source, with its people. */
export class DataSourceHolderDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;

  @ApiProperty({ enum: DataHolderSource })
  source: DataHolderSource;

  @ApiPropertyOptional()
  hubExternalIdentifier?: string;

  @ApiPropertyOptional({ description: 'For an imported data holder: the name of the file' })
  importFileName?: string;

  @ApiProperty({ description: 'Set by Admin when creating the data source; cannot be removed' })
  first: boolean;

  @ApiPropertyOptional({ description: 'When it was set or added, from the change log' })
  addedAt?: Date;

  @ApiPropertyOptional()
  addedByName?: string;

  @ApiProperty({ type: HolderPersonDto, isArray: true })
  people: HolderPersonDto[];
}

/** A person as an entry under "Changes" names them. */
export class ChangedPersonDto {
  @ApiProperty()
  id: string;

  @ApiPropertyOptional()
  name?: string;
}

/** One entry under "Changes": who, when, what (FDPG-57). */
export class DataSourceChangeDto {
  @ApiProperty()
  at: Date;

  @ApiProperty({ enum: DataSourceChangeAction })
  action: DataSourceChangeAction;

  @ApiPropertyOptional()
  byName?: string;

  @ApiPropertyOptional({ example: 'DataSourceAdmin' })
  byRole?: string;

  @ApiPropertyOptional()
  dataHolderId?: string;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  dataHolderName?: LocalizedTextDto;

  @ApiPropertyOptional({ type: ChangedPersonDto, isArray: true })
  peopleAdded?: ChangedPersonDto[];

  @ApiPropertyOptional({ type: ChangedPersonDto, isArray: true })
  peopleRemoved?: ChangedPersonDto[];
}

/** The page "Data holders" of one data source (FDPG-57). */
export class DataSourceHoldersDto {
  @ApiProperty({ example: 'GEMTEX' })
  key: string;

  @ApiProperty({ example: 'GeMTeX' })
  shortName: string;

  @ApiProperty({ type: DataSourceHolderDto, isArray: true, description: 'The first data holder comes first' })
  holders: DataSourceHolderDto[];

  @ApiProperty({ type: DataSourceChangeDto, isArray: true, description: 'Newest first' })
  changes: DataSourceChangeDto[];

  @ApiProperty({ description: 'True when Keycloak could not be read: people show by id only' })
  peopleUnavailable: boolean;
}

/** A data holder of the shared list that the data source does not have yet ("Add data holder"). */
export class HolderCandidateDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;
}

/** Body of `POST /data-source-configs/{key}/data-holders`. */
export class DataSourceHoldersAddDto {
  @Expose()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_HOLDERS_PER_CALL)
  @IsMongoId({ each: true })
  @ApiProperty({ type: [String], description: 'Ids of data holders in the shared list' })
  dataHolderIds: string[];
}

/** Body of `PUT /data-source-configs/{key}/data-holders/{holderId}/people`. */
export class HolderPeopleUpdateDto {
  @Expose()
  @IsArray()
  @ArrayMaxSize(MAX_PEOPLE_PER_HOLDER)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @ApiProperty({
    type: [String],
    description: 'Keycloak ids of DataSourceMember accounts with the key. The list replaces the people of the holder',
  })
  accountIds: string[];
}

/** One step of "Before researchers see it" (FDPG-26). */
export class ReadinessStepDto {
  @ApiProperty({ enum: [...Object.values(ReadinessItem), 'ACTIVE'] })
  item: ReadinessItem | 'ACTIVE';

  @ApiProperty({ enum: ReadinessState })
  state: ReadinessState;
}

/** "Before researchers see it" of one data source: the four steps in order (FDPG-26). */
export class DataSourceReadinessDto {
  @ApiProperty({ type: ReadinessStepDto, isArray: true })
  steps: ReadinessStepDto[];

  @ApiProperty({ description: 'Method C needs no released template or data dictionary' })
  variablesNeeded: boolean;
}

/** Body of `PATCH /data-source-configs/{key}/withdrawn-decision`. */
export class WithdrawnDecisionDto {
  @Expose()
  @IsEnum(WithdrawnChoice)
  @ApiProperty({ enum: WithdrawnChoice })
  choice: WithdrawnChoice;
}

/** Admin's recorded choice on a withdrawn Hub record. */
export class WithdrawnDecisionGetDto {
  @ApiProperty({ enum: WithdrawnChoice })
  choice: WithdrawnChoice;

  @ApiProperty()
  at: Date;

  @ApiPropertyOptional()
  byName?: string;
}
