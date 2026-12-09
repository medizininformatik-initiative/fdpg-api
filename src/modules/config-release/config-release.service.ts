import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, isValidObjectId, Model } from 'mongoose';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { ConfigReleaseGetDto, ConfigReleaseQueryDto } from './dto/config-release.dto';
import { ConfigRelease, ConfigReleaseDocument } from './schema/config-release.schema';

/**
 * Release requests (minimal release). Skeleton of 9 December 2026: Admin's list and one request.
 * Creating a request, "Release" and "Send back" come with the minimal-release ticket.
 */
@Injectable()
export class ConfigReleaseService {
  constructor(@InjectModel(ConfigRelease.name) private readonly releaseModel: Model<ConfigReleaseDocument>) {}

  /** Oldest first, as Admin's "Releases" lists them. */
  async findAll(query: ConfigReleaseQueryDto = {}): Promise<ConfigReleaseGetDto[]> {
    const filter: FilterQuery<ConfigRelease> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.source) {
      filter.dataSourceKey = normalizeDataSourceKey(query.source);
    }
    const requests = await this.releaseModel.find(filter).sort({ requestedAt: 1 }).lean();
    return requests.map((request) => this.toDto(request));
  }

  async findById(id: string): Promise<ConfigReleaseGetDto> {
    const request = isValidObjectId(id) ? await this.releaseModel.findById(id).lean() : null;
    if (!request) {
      throw new NotFoundException(`No release request ${id}`);
    }
    return this.toDto(request);
  }

  private toDto(request: ConfigRelease): ConfigReleaseGetDto {
    return {
      _id: String(request._id),
      dataSourceKey: request.dataSourceKey,
      kind: request.kind,
      targetId: request.targetId,
      wave: request.wave,
      status: request.status,
      changeNote: request.changeNote,
      requestedBy: request.requestedBy,
      requestedAt: request.requestedAt,
      decidedBy: request.decidedBy,
      decidedAt: request.decidedAt,
      sendBackReason: request.sendBackReason,
      releasedVersion: request.releasedVersion,
    };
  }
}
