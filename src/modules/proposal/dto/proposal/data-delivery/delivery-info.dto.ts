import { Expose, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDate, IsEnum, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';
import { SubDeliveryGetDto, SubDeliveryUpdateDto } from './sub-delivery.dto';
import { DeliveryInfoStatus } from 'src/modules/proposal/enums/delivery-info-status.enum';
import { WithIdForObjectDto } from 'src/shared/dto/with-id-for-object.dto';

export class DeliveryInfoUpdateDto extends WithIdForObjectDto {
  @Expose()
  @IsString()
  @IsNotEmpty()
  name: string;

  @Expose()
  @Type(() => Date)
  @IsDate()
  deliveryDate: Date;

  @Expose()
  @IsEnum(DeliveryInfoStatus)
  status: DeliveryInfoStatus;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubDeliveryUpdateDto)
  subDeliveries: SubDeliveryUpdateDto[];

  @Expose()
  @IsString()
  @IsNotEmpty()
  dms: string;

  @Expose()
  @IsBoolean()
  manualEntry: boolean;
}

export class DeliveryInfoGetDto extends WithIdForObjectDto {
  @Expose()
  name: string;

  @Expose()
  @Type(() => Date)
  @IsDate()
  deliveryDate: Date;

  @Expose()
  @IsEnum(DeliveryInfoStatus)
  status: DeliveryInfoStatus;

  @Expose()
  @Type(() => SubDeliveryGetDto)
  subDeliveries: SubDeliveryGetDto[];

  @Expose()
  @Type(() => Date)
  @IsDate()
  lastSynced: Date;

  @Expose()
  @Type(() => Date)
  createdAt?: Date;

  @Expose()
  @Type(() => Date)
  updatedAt?: Date;

  @Expose()
  @IsString()
  @IsNotEmpty()
  dms: string;

  @Expose()
  @IsBoolean()
  manualEntry: boolean;

  @Expose()
  @IsString()
  @IsOptional()
  resultUrl?: string;

  @Expose()
  @IsDate()
  @IsOptional()
  forwardedOnDate?: Date;

  @Expose()
  @IsDate()
  @IsOptional()
  fetchedResultsOn?: Date;

  // Set only for DIZ members, by getDataDeliveryForLocation (data-delivery-for-location.util.ts).
  // Rows that are DELIVERED or ACCEPTED, out of locationCount.
  deliveredLocationCount?: number;

  // Set only for DIZ members: rows of this delivery that are not CANCELED.
  locationCount?: number;
}
