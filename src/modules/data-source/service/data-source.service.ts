import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { DataSourceCrudService } from './data-source-crud.service';
import { DataSourceStatus } from '../enum/data-source-status.enum';
import {
  DataSourceDto,
  DataSourcePaginatedResultDto,
  DataSourcePaginationParamsDto,
  DataSourceSearchParamsDto,
} from '../dto/data-source.dto';
import { DataSource, DataSourceDocument } from '../schema/data-source.schema';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { BUILT_IN_HUB_RECORDS } from 'src/shared/constants/data-source-key.constants';

@Injectable()
export class DataSourceService {
  constructor(
    private readonly dataSourceCrudService: DataSourceCrudService,
    private readonly dataHolderService: DataHolderService,
  ) {}

  private mapToDto(document: DataSourceDocument): DataSourceDto {
    return plainToInstance(DataSourceDto, document.toObject(), {
      excludeExtraneousValues: true,
    });
  }

  private mapToDtos(documents: DataSourceDocument[]): DataSourceDto[] {
    return documents.map((doc) => this.mapToDto(doc));
  }

  /**
   * Searches data sources by NFDI4Health identifier or title with pagination.
   * Supports optional status filtering and sorting.
   *
   * @param searchParams - Search query, status filter, sort parameters, and language preference
   * @param paginationParams - Page number and page size
   * @param onlyActive - If true, only searches active data sources
   * @returns Paginated search results with metadata
   */
  async searchWithPagination(
    searchParams: DataSourceSearchParamsDto,
    paginationParams: DataSourcePaginationParamsDto,
    onlyActive: boolean,
  ): Promise<DataSourcePaginatedResultDto> {
    const { query, status, sortBy, sortOrder, language } = searchParams;
    const { page, pageSize } = paginationParams;

    const skip = (page - 1) * pageSize;

    const result = await this.dataSourceCrudService.searchByQueryAndStatus(
      onlyActive,
      query,
      status,
      skip,
      pageSize,
      sortBy,
      sortOrder,
      language,
    );

    const totalPages = Math.ceil(result.total / pageSize);

    return {
      data: this.mapToDtos(result.data),
      total: result.total,
      page,
      pageSize,
      totalPages,
    };
  }

  /**
   * Gets paginated list of data sources with optional status filter.
   *
   * @param status - Optional status filter
   * @param paginationParams - Page number and page size
   * @returns Paginated results with metadata
   */
  async getPaginated(
    status: DataSourceStatus | undefined,
    paginationParams: DataSourcePaginationParamsDto,
    onlyActive: boolean,
  ): Promise<DataSourcePaginatedResultDto> {
    return await this.searchWithPagination({ status }, paginationParams, onlyActive);
  }

  async getByExternalIdentifier(externalIdentifier: string): Promise<DataSourceDto | null> {
    const document = await this.dataSourceCrudService.findByExternalIdentifier(externalIdentifier);
    return document ? this.mapToDto(document) : null;
  }

  /** When each of the given Hub records left the Hub, for those that did (F1: the registry shows the date). */
  async findWithdrawnDates(externalIdentifiers: string[]): Promise<Map<string, Date>> {
    const withdrawn = await this.dataSourceCrudService.findWithdrawn(externalIdentifiers);
    return new Map(withdrawn.map((record) => [record.externalIdentifier, record.withdrawnAt]));
  }

  /** The Hub details page 1 shows under "More info", by external identifier; withdrawn records are left out. */
  async findDetailsForResearchers(
    externalIdentifiers: string[],
  ): Promise<Map<string, Pick<DataSource, 'externalIdentifier' | 'titles' | 'descriptions' | 'keywords'>>> {
    const records = await this.dataSourceCrudService.findDetailsForResearchers(externalIdentifiers);
    return new Map(records.map((record) => [record.externalIdentifier, record]));
  }

  async getById(id: string): Promise<DataSourceDto | null> {
    const document = await this.dataSourceCrudService.findById(id);
    return document ? this.mapToDto(document) : null;
  }

  /**
   * Approves a pending Hub record with at least one data holder from the list (F1). Approving means only that
   * the record may become a data source; nothing becomes visible to researchers.
   */
  async approve(externalIdentifier: string, dataHolderIds: string[] | undefined): Promise<void> {
    // MII stays built into FDPG and never becomes a configured data source, so its record is never approved: a data
    // holder chosen for it would show as "waiting" in the list for good (N2).
    if (BUILT_IN_HUB_RECORDS[String(externalIdentifier ?? '').trim()] === PlatformIdentifier.Mii) {
      throw new BadRequestException('The Health Study Hub record of MII is built into FDPG and is not approved');
    }
    const ids = [...new Set((dataHolderIds ?? []).map((id) => String(id).trim()).filter((id) => !!id))];
    if (!ids.length) {
      throw new BadRequestException('Choose at least one data holder');
    }

    const record = await this.dataSourceCrudService.findByExternalIdentifier(externalIdentifier);
    if (!record) {
      throw new NotFoundException(`Data source with external ID ${externalIdentifier} not found`);
    }
    if (record.withdrawnAt) {
      throw new ConflictException('The record was withdrawn from the Health Study Hub');
    }
    if (record.status !== DataSourceStatus.PENDING) {
      throw new ConflictException('The record is not waiting for approval');
    }

    for (const id of ids) {
      if (!(await this.dataHolderService.exists(id))) {
        throw new BadRequestException(`The data holder ${id} is not in the list`);
      }
    }

    // Another approval or a sync may have changed the record since it was read.
    if (!(await this.dataSourceCrudService.approve(externalIdentifier, ids))) {
      throw new ConflictException('The record is not waiting for approval');
    }
  }

  /**
   * Activates or deactivates a data source.
   */
  async setActive(externalIdentifier: string, active: boolean): Promise<boolean> {
    return await this.dataSourceCrudService.updateActive(externalIdentifier, active);
  }
}
