import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { escapeRegExp } from 'lodash';
import { Model } from 'mongoose';
import { DataSource, DataSourceDocument } from '../schema/data-source.schema';
import { DataSourceOrigin, DataSourceStatus, DataSourceSortField, SortOrder } from '../enum/data-source-status.enum';
import { Language } from 'src/shared/enums/language.enum';

@Injectable()
export class DataSourceCrudService {
  constructor(
    @InjectModel(DataSource.name)
    private readonly dataSourceModel: Model<DataSourceDocument>,
  ) {}

  private readonly logger = new Logger(DataSourceCrudService.name);

  /**
   * Finds a data source by its external identifier.
   */
  async findByExternalIdentifier(externalIdentifier: string): Promise<DataSourceDocument | null> {
    return await this.dataSourceModel.findOne({ externalIdentifier }).exec();
  }

  /**
   * Finds a data source by its MongoDB _id.
   */
  async findById(id: string): Promise<DataSourceDocument | null> {
    return await this.dataSourceModel.findById(id).exec();
  }

  /**
   * Finds all data sources with optional filters.
   */
  async findAll(filter: Partial<DataSource> = {}): Promise<DataSourceDocument[]> {
    return await this.dataSourceModel.find(filter).exec();
  }

  /**
   * Finds data sources by status.
   */
  async findByStatus(status: DataSourceStatus): Promise<DataSourceDocument[]> {
    return await this.dataSourceModel.find({ status }).exec();
  }

  /**
   * Creates a new data source.
   */
  async create(dataSource: Partial<DataSource>): Promise<DataSourceDocument> {
    return await this.dataSourceModel.create(dataSource);
  }

  /**
   * Updates a data source by its external identifier.
   * Returns true if the document was found and updated.
   */
  async updateByExternalIdentifier(externalIdentifier: string, update: Partial<DataSource>): Promise<boolean> {
    const result = await this.dataSourceModel.updateOne({ externalIdentifier }, { $set: update }).exec();
    return result.matchedCount > 0;
  }

  /**
   * Upserts a data source (update if exists, create if not).
   * When updating an existing data source, preserves the status, the active flag and the chosen data holders,
   * and clears `withdrawnAt`, because the record came back from the Hub.
   */
  async upsertByExternalIdentifier(
    externalIdentifier: string,
    dataSource: Partial<DataSource>,
  ): Promise<{ created: boolean }> {
    const existing = await this.findByExternalIdentifier(externalIdentifier);

    if (existing) {
      // Preserve status and active flag from existing record
      const updateData = { ...dataSource };
      delete updateData.status;
      delete updateData.active;
      delete updateData.dataHolderIds;
      delete updateData.withdrawnAt;

      await this.dataSourceModel
        .updateOne({ externalIdentifier }, { $set: updateData, $unset: { withdrawnAt: 1 } })
        .exec();

      return {
        created: false,
      };
    } else {
      await this.create({ ...dataSource, externalIdentifier });
      return { created: true };
    }
  }

  /**
   * What page 1 shows of the given Hub records under "More info" (FDPG-26): titles, descriptions and keywords. A
   * withdrawn record is left out, so its data source shows only what Admin wrote.
   */
  async findDetailsForResearchers(
    externalIdentifiers: string[],
  ): Promise<Pick<DataSource, 'externalIdentifier' | 'titles' | 'descriptions' | 'keywords'>[]> {
    if (!externalIdentifiers.length) {
      return [];
    }
    return this.dataSourceModel
      .find(
        { externalIdentifier: { $in: externalIdentifiers }, withdrawnAt: { $exists: false } },
        { externalIdentifier: 1, titles: 1, descriptions: 1, keywords: 1 },
      )
      .lean()
      .exec();
  }

  /** The withdrawn records among the given external identifiers, with only the identifier and the date. */
  async findWithdrawn(
    externalIdentifiers: string[],
  ): Promise<Pick<DataSource, 'externalIdentifier' | 'withdrawnAt'>[]> {
    if (!externalIdentifiers.length) {
      return [];
    }
    return this.dataSourceModel
      .find(
        { externalIdentifier: { $in: externalIdentifiers }, withdrawnAt: { $exists: true } },
        { externalIdentifier: 1, withdrawnAt: 1 },
      )
      .lean()
      .exec();
  }

  /**
   * Marks every record of the origin that is not in `returnedIdentifiers` as withdrawn, unless it already is.
   * Called only after a complete synchronisation (F1).
   * @returns the number of records newly marked
   */
  async markWithdrawnExcept(origin: DataSourceOrigin, returnedIdentifiers: string[], at: Date): Promise<number> {
    const result = await this.dataSourceModel
      .updateMany(
        { origin, externalIdentifier: { $nin: returnedIdentifiers }, withdrawnAt: { $exists: false } },
        { $set: { withdrawnAt: at } },
      )
      .exec();
    return result.modifiedCount;
  }

  /**
   * Approves a pending record that is not withdrawn, with the data holders Admin chose, and stores the approval
   * date. It switches nothing on for researchers (F1: the "Active" switch sits on the configured data source).
   * The filter makes two approvals at the same time safe: only one of them changes the record.
   * @returns true when the record was pending and is now approved
   */
  async approve(externalIdentifier: string, dataHolderIds: string[]): Promise<boolean> {
    const result = await this.dataSourceModel
      .updateOne(
        { externalIdentifier, status: DataSourceStatus.PENDING, withdrawnAt: { $exists: false } },
        { $set: { status: DataSourceStatus.APPROVED, approvalDate: new Date(), dataHolderIds } },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  /**
   * Updates the active flag of a data source.
   */
  async updateActive(externalIdentifier: string, active: boolean): Promise<boolean> {
    return await this.updateByExternalIdentifier(externalIdentifier, { active });
  }

  /**
   * Searches data sources by query text and optional status with pagination.
   * Searches in:
   * - externalIdentifier (case-insensitive partial match)
   * - titles.value (case-insensitive partial match in any language)
   *
   * @param onlyActive - If true, only returns active and approved data sources
   * @param query - Search text for identifier or title (optional)
   * @param status - Optional status filter
   * @param skip - Number of documents to skip for pagination (optional)
   * @param limit - Maximum number of documents to return (optional)
   * @param sortBy - Field to sort by (optional, defaults to TITLE)
   * @param sortOrder - Sort order ASC or DESC (optional, defaults to ASC)
   * @param language - Preferred language for title sorting (optional, defaults to EN)
   * @returns Object with data array and total count
   */
  async searchByQueryAndStatus(
    onlyActive: boolean,
    query?: string,
    status?: DataSourceStatus,
    skip?: number,
    limit?: number,
    sortBy?: DataSourceSortField,
    sortOrder?: SortOrder,
    language?: Language,
  ): Promise<{ data: DataSourceDocument[]; total: number }> {
    const filter: Record<string, unknown> = {};

    if (onlyActive) {
      filter.status = DataSourceStatus.APPROVED;
      filter.active = true;
    }

    // Add status filter if provided
    if (status && !onlyActive) {
      filter.status = status;
    }

    // Add text search filter if query provided
    if (query && query.trim()) {
      // The user's text is matched literally, so "(" or "*" find themselves instead of breaking the query.
      const searchRegex = new RegExp(escapeRegExp(query.trim()), 'i');
      filter.$or = [{ externalIdentifier: searchRegex }, { 'titles.value': searchRegex }];
    }

    // Build sort object
    const sort: { [key: string]: 1 | -1 } = {};
    const sortField = sortBy || DataSourceSortField.TITLE;
    const order = sortOrder === SortOrder.DESC ? -1 : 1;
    const preferredLanguage = language || Language.EN;

    switch (sortField) {
      case DataSourceSortField.TITLE:
        // For title sorting, we need to fetch all and sort in application layer
        // to properly handle language preference with fallback
        break;
      case DataSourceSortField.EXTERNAL_IDENTIFIER:
        sort.externalIdentifier = order;
        break;
      case DataSourceSortField.STATUS:
        sort.status = order;
        break;
      case DataSourceSortField.CREATED_AT:
        sort.createdAt = order;
        break;
      case DataSourceSortField.UPDATED_AT:
        sort.updatedAt = order;
        break;
      default:
        // Default to no DB sort, will be handled in app layer
        break;
    }

    // For title sorting, we need to handle it differently
    const shouldSortByTitleInApp = sortField === DataSourceSortField.TITLE;

    if (shouldSortByTitleInApp) {
      // Get total count
      const total = await this.dataSourceModel.countDocuments(filter).exec();

      // Fetch all matching documents (we'll sort and paginate in memory)
      // This is necessary for proper language-based sorting
      const allData = await this.dataSourceModel.find(filter).exec();

      // Sort by title with language preference
      const sortedData = allData.sort((a, b) => {
        const titleA = this.getTitleByLanguage(a.titles, preferredLanguage);
        const titleB = this.getTitleByLanguage(b.titles, preferredLanguage);
        const comparison = titleA.localeCompare(titleB, 'en', { sensitivity: 'base' });
        return order === 1 ? comparison : -comparison;
      });

      // Apply pagination
      const start = skip || 0;
      const end = limit ? start + limit : sortedData.length;
      const paginatedData = sortedData.slice(start, end);

      return { data: paginatedData, total };
    } else {
      // Build query with DB-level sorting
      let dataQuery = this.dataSourceModel.find(filter).sort(sort);

      // Apply pagination if provided
      if (skip !== undefined) {
        dataQuery = dataQuery.skip(skip);
      }
      if (limit !== undefined) {
        dataQuery = dataQuery.limit(limit);
      }

      // Execute query and count in parallel
      const [data, total] = await Promise.all([dataQuery.exec(), this.dataSourceModel.countDocuments(filter).exec()]);

      return { data, total };
    }
  }

  /**
   * Gets title in preferred language with fallback logic:
   * 1. Preferred language
   * 2. English (EN)
   * 3. First available title
   */
  private getTitleByLanguage(
    titles: Array<{ language: Language; value: string }>,
    preferredLanguage: Language,
  ): string {
    // Try preferred language
    const preferredTitle = titles.find((t) => t.language === preferredLanguage);
    if (preferredTitle) return preferredTitle.value;

    // Fallback to English
    const enTitle = titles.find((t) => t.language === Language.EN);
    if (enTitle) return enTitle.value;

    // Fallback to first available
    return titles[0]?.value || '';
  }
}
