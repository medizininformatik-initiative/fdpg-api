import { Expose, plainToClass, Transform } from 'class-transformer';
import { Role } from 'src/shared/enums/role.enum';
import { parseGroupToUser, PartialUser } from 'src/shared/utils/user-group.utils';

import { UploadDto, UploadGetDto } from '../dto/upload.dto';
import { DirectUpload, UploadType, UseCaseUpload } from '../enums/upload-type.enum';

const generalAccessTypes = [
  DirectUpload.EthicVote,
  DirectUpload.EthicVoteDeclarationOfNonResponsibility,
  DirectUpload.GeneralAppendix,
  DirectUpload.ContractAppendix,
  DirectUpload.ProjectLogo,
  UseCaseUpload.SkipContract,
  UseCaseUpload.ContractDraft,
  UseCaseUpload.FeasibilityQuery,
  UseCaseUpload.ProposalPDF,
  UseCaseUpload.ReportUpload,
] as UploadType[];

/** The keys `PlatformIdentifier` had before FDPG-26 (`Object.keys` of `{ Mii: 'MII', DIFE: 'DIFE' }`). */
const LEGACY_PLATFORM_KEYS = ['Mii', 'DIFE'] as const;

export const ExposeUpload = () => (target: object, propertyKey: string) => {
  Expose()(target, propertyKey);
  Transform((params) => {
    const user = parseGroupToUser(params.options.groups);

    return params.obj[propertyKey]
      ? params.obj[propertyKey]
          .filter((upload: UploadDto) => {
            if (generalAccessTypes.includes(upload.type)) {
              return true;
            }
            return checkAccessForUser(user, upload);
          })
          .map((upload) => plainToClass(UploadGetDto, upload))
      : [];
  })(target, propertyKey);
};

const checkAccessForUser = (user: PartialUser, upload: UploadDto): boolean => {
  if (
    (user.singleKnownRole === Role.FdpgMember || user.singleKnownRole === Role.DataSourceMember) &&
    upload.type === UseCaseUpload.ProposalPDF
  ) {
    // MII exactly as today: this compares with the enum's former keys, `Mii` and `DIFE`. FDPG-26 renamed the key
    // `DIFE` to `LegacyDife`, so the old names are written out to keep who sees which proposal PDF unchanged.
    if (!LEGACY_PLATFORM_KEYS.some((source) => upload.blobName.endsWith(source) || upload.fileName.endsWith(source))) {
      // legacy compatibility
      return true;
    } else {
      return user.assignedDataSources.some(
        (source) => upload.blobName.endsWith(source) || upload.fileName.endsWith(source),
      );
    }
  }

  if (
    user.singleKnownRole === Role.FdpgMember ||
    user.singleKnownRole === Role.DataSourceMember ||
    user.singleKnownRole === Role.Researcher
  ) {
    return true;
  }

  const isFromLocation = user.singleKnownRole === Role.DizMember || user.singleKnownRole === Role.UacMember;
  if (isFromLocation && upload.owner.miiLocation === user.miiLocation) {
    return true;
  }
};
