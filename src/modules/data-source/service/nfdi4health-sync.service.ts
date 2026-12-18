import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Nfdi4HealthService } from './nfdi4health.service';
import { DataSourceCrudService } from './data-source-crud.service';
import { Nfdi4HealthMapper } from '../utils/nfdi4health-mapper.util';
import { IExternalSyncService, ISyncStats } from '../interface/external-sync.interface';
import { DataSourceOrigin } from '../enum/data-source-status.enum';

/**
 * Service responsible for synchronizing NFDI4Health data with local database.
 * Handles orchestration of data fetching, mapping, and persistence.
 * Implements locking mechanism to prevent concurrent sync operations.
 * Implements IExternalSyncService interface for use with sync coordinator.
 */
@Injectable()
export class Nfdi4HealthSyncService implements IExternalSyncService {
  constructor(
    private readonly nfdi4HealthService: Nfdi4HealthService,
    private readonly dataSourceCrudService: DataSourceCrudService,
  ) {}

  private readonly logger = new Logger(Nfdi4HealthSyncService.name);

  /**
   * Lock flag to prevent concurrent sync operations.
   * Only one sync can run at a time per application instance.
   */
  private isSyncRunning = false;

  /**
   * Timestamp of when the current sync started.
   */
  private syncStartedAt: Date | null = null;

  /**
   * Checks if a sync operation is currently running.
   * @returns True if sync is running, false otherwise
   */
  isSyncInProgress(): boolean {
    return this.isSyncRunning;
  }

  /**
   * Gets the timestamp when the current sync started.
   * @returns Date when sync started or null if no sync is running
   */
  getSyncStartTime(): Date | null {
    return this.syncStartedAt;
  }

  /**
   * Gets the origin/source for this sync service.
   * @returns DataSourceOrigin enum value
   */
  getOrigin(): DataSourceOrigin {
    return DataSourceOrigin.NFDI4HEALTH;
  }

  /**
   * Synchronizes all data from NFDI4Health to database.
   * - Creates new entries with PENDING status
   * - Updates existing entries, and clears `withdrawnAt` on every record that came back
   * - After a complete run (no error, no limit, as many records as the Hub reported), marks every other
   *   NFDI4Health record as withdrawn (F1). The sync never deletes a record.
   * - Returns statistics about the sync operation
   * - Throws ConflictException if sync is already running
   */
  async syncData(maxResults?: number): Promise<ISyncStats> {
    // Check if sync is already running
    if (this.isSyncRunning) {
      const runningDuration = this.syncStartedAt
        ? `Started ${Math.round((Date.now() - this.syncStartedAt.getTime()) / 1000)}s ago`
        : 'Running';

      this.logger.warn('Sync already in progress, rejecting new sync request');
      throw new ConflictException(
        `Synchronization is already in progress. ${runningDuration}. Please wait for it to complete.`,
      );
    }

    // Acquire lock
    this.isSyncRunning = true;
    this.syncStartedAt = new Date();

    const startTime = Date.now();
    const stats: ISyncStats = {
      fetched: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      errors: 0,
      withdrawn: 0,
    };

    this.logger.log('Starting NFDI4Health data synchronization...');

    try {
      // Fetch all data from NFDI4Health
      const { items: allData, total } = await this.nfdi4HealthService.getAll(20, maxResults);
      stats.fetched = allData.length;
      const returnedIdentifiers: string[] = [];

      this.logger.log(`Processing ${allData.length} studies from NFDI4Health`);

      // Process each item
      for (const item of allData) {
        try {
          const externalIdentifier = item.resource.identifier;

          // Check if entry already exists
          const existing = await this.dataSourceCrudService.findByExternalIdentifier(externalIdentifier);

          // Map the data using the mapper util
          const mappedData = Nfdi4HealthMapper.mapToDataSource(item, existing?.status);

          // Upsert using DataSourceService
          const result = await this.dataSourceCrudService.upsertByExternalIdentifier(externalIdentifier, mappedData);
          returnedIdentifiers.push(externalIdentifier);

          if (result.created) {
            stats.created++;
            this.logger.debug(`Created ${externalIdentifier} (status: PENDING)`);
          } else {
            stats.updated++;

            this.logger.debug(`Updated ${externalIdentifier}`);
          }
        } catch (error) {
          stats.errors++;
          this.logger.error(`Failed to process study ${item.resource.identifier}: ${error.message}`, error.stack);
        }
      }

      // Only a complete run may say that a record left the Hub: a limit, an error or a short fetch marks nothing.
      // An empty answer marks nothing either: it more likely means a broken query than a Hub without records.
      const isComplete = !maxResults && stats.errors === 0 && total > 0 && allData.length === total;
      if (isComplete) {
        stats.withdrawn = await this.dataSourceCrudService.markWithdrawnExcept(
          DataSourceOrigin.NFDI4HEALTH,
          returnedIdentifiers,
          new Date(),
        );
      } else {
        this.logger.warn(
          `Synchronization incomplete (fetched ${allData.length} of ${total}, ${stats.errors} errors` +
            `${maxResults ? `, limit ${maxResults}` : ''}): no record is marked as withdrawn`,
        );
      }

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      this.logger.log(
        `Synchronization completed in ${duration}s - ` +
          `Fetched: ${stats.fetched}, Created: ${stats.created}, ` +
          `Updated: ${stats.updated}, Skipped: ${stats.skipped}, ` +
          `Errors: ${stats.errors}, Withdrawn: ${stats.withdrawn}`,
      );

      return stats;
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      this.logger.error(`Synchronization failed after ${duration}s: ${error.message}`, error.stack);
      throw error;
    } finally {
      // Always release lock, even if sync failed
      this.isSyncRunning = false;
      this.syncStartedAt = null;
      this.logger.debug('Sync lock released');
    }
  }
}
