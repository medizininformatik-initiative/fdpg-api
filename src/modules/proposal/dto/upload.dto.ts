import { Exclude, Expose } from 'class-transformer';
import { ExposeId } from 'src/shared/decorators/transform/expose-id.decorator';
import { OwnerDto } from 'src/shared/dto/owner.dto';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { UploadType } from '../enums/upload-type.enum';
import { Types } from 'mongoose';
import { SupportedMimetype } from '../enums/supported-mime-type.enum';
import { getOwner } from 'src/shared/utils/get-owner.util';
import { ApiProperty } from '@nestjs/swagger';
import { ScanGateResult } from 'src/modules/antivirus/antivirus.service';

@Exclude()
export class UploadGetDto {
  @ExposeId()
  _id: string;

  @Expose()
  fileName: string;

  @Expose()
  fileSize: number;

  @Expose()
  type: UploadType;

  @Expose()
  mimetype: SupportedMimetype;

  @Expose()
  createdAt: Date;

  @Expose()
  @ApiProperty({
    description:
      'Currently only delivered for reports. Please use uploads controller to get the download link for other uploads',
  })
  downloadUrl?: string;
}

export class UploadDto extends UploadGetDto {
  /**
   * @param blobName
   * @param file
   * @param type
   * @param user
   * @param scan What the scan gate concluded about this file, as the storage service returned it.
   * Undefined for a file the gate never saw.
   */
  constructor(
    blobName: string,
    file: Express.Multer.File,
    type: UploadType,
    user: IRequestUser,
    scan?: ScanGateResult,
  ) {
    super();
    this._id = new Types.ObjectId().toString();
    this.fileName = file.originalname;
    this.fileSize = file.size;
    this.blobName = blobName;
    this.type = type;
    this.mimetype = file.mimetype as SupportedMimetype;
    this.owner = getOwner(user);

    if (scan && !scan.scanned) {
      this.unscanned = true;
    }
  }

  blobName: string;

  owner: OwnerDto;

  /** Recorded only on a file kept without a completed scan. Never exposed to clients. */
  unscanned?: boolean;
}
