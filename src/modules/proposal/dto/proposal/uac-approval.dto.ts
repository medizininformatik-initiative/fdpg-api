import { Exclude, Expose, Type } from 'class-transformer';
import { ProjectComponentDataAmountDto } from '../project-component-data-amount.dto';
import { ExposeId } from 'src/shared/decorators/transform/expose-id.decorator';

@Exclude()
export class UacApprovalGetDto {
  @Expose()
  location: string;

  @Expose()
  dataAmount: number;

  @Expose()
  isContractSigned?: boolean;

  @Expose()
  projectComponentIds?: string[];

  @Expose()
  @Type(() => ProjectComponentDataAmountDto)
  projectComponentDataAmounts?: ProjectComponentDataAmountDto[];

  @ExposeId()
  _id: string;

  @Expose()
  createdAt: Date;

  @Expose()
  signedAt?: Date;

  @Expose()
  isLate?: boolean;
}
