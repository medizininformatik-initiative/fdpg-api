import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClassTransformOptions, plainToClass } from 'class-transformer';
import { Error as MongooseError, Model } from 'mongoose';
import { SharedService } from 'src/shared/shared.service';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { getOwner } from 'src/shared/utils/get-owner.util';
import { convertUserToGroups } from 'src/shared/utils/user-group.utils';
import { validateMatchingId } from 'src/shared/utils/validate-matching-ids.util';
import { SortOrderDto } from '../../../shared/dto/sort-order.dto';
import { EventEngineService } from '../../event-engine/event-engine.service';
import { ProposalCreateDto, ProposalGetDto, ProposalGetListDto, ProposalUpdateDto } from '../dto/proposal/proposal.dto';
import { PanelQuery } from '../enums/panel-query.enum';
import { ProposalValidation } from '../enums/porposal-validation.enum';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { GetListProjection } from '../schema/constants/get-list.projection';
import { Proposal, ProposalDocument } from '../schema/proposal.schema';
import { StatusChangeService } from './status-change.service';
import { ProposalSyncService } from './proposal-sync.service';
import { IProposalGetListSchema } from '../types/proposal-get-list-schema.interface';
import { mergeProposal } from '../utils/merge-proposal.util';
import { getProposalFilter } from '../utils/proposal-filter/proposal-filter.util';
import { addHistoryItemForStatus } from '../utils/proposal-history.util';
import { validateProposalAccess } from '../utils/validate-access.util';
import { validateStatusChange } from '../utils/validate-status-change.util';
import {
  addFinalCheckConfirmation,
  isConfiguredHandIn,
  refuseConfiguredHandInOutsidePageNine,
} from '../utils/final-check.util';
import { GuideService, IConfirmedFinalCheck, IDataSourceStatements } from 'src/modules/guide/guide.service';
import { isReturnFromFinished } from '../utils/return-from-finished.util';
import { CheckUniqueProposalDto } from '../dto/check-unique-proposal.dto';
import { Role } from 'src/shared/enums/role.enum';
import { ProposalFormService } from 'src/modules/proposal-form/proposal-form.service';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { FormDefinitionService } from 'src/modules/form-definition/form-definition.service';
import { VariablesSettingsService } from 'src/modules/form-definition/variables-settings.service';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import {
  ConfiguredDataSourcePart,
  ConfiguredVariableFile,
} from '../schema/sub-schema/configured-data-source-part.schema';
import { refuseNewLegacyDife, refuseWriteToLegacyDife } from '../utils/legacy-dife.util';
import { ProposalType } from '../enums/proposal-type.enum';
import { SyncStatus } from '../enums/sync-status.enum';
import { ModificationContext } from '../enums/modification-context.enum';
import { LocationService } from 'src/modules/location/service/location.service';
import { Location } from 'src/modules/location/schema/location.schema';
import { researcherAllowedQuery } from '../utils/proposal-filter/researcher/researcher-filter.util';
import { fdpgAllowedQuery } from '../utils/proposal-filter/fdpg/fdpg-filter.util';
import { dizAllowedQuery } from '../utils/proposal-filter/diz/diz-filter.util';
import { uacAllowedQuery } from '../utils/proposal-filter/uac/uac-filter.util';
import { isSameEmail } from 'src/shared/utils/email.util';
import { ResearcherDictionaryService } from 'src/modules/data-dictionary/service/researcher-dictionary.service';
import { hasText } from '../utils/optional-basic-fields.util';

@Injectable()
export class ProposalCrudService {
  private readonly logger = new Logger(ProposalCrudService.name);

  constructor(
    @InjectModel(Proposal.name)
    private proposalModel: Model<ProposalDocument>,
    private eventEngineService: EventEngineService,
    private sharedService: SharedService,
    private statusChangeService: StatusChangeService,
    private proposalFormService: ProposalFormService,
    private proposalSyncService: ProposalSyncService,
    private locationService: LocationService,
    private dataSourceConfigService: DataSourceConfigService,
    private guideService: GuideService,
    private formDefinitionService: FormDefinitionService,
    private variablesSettingsService: VariablesSettingsService,
    private researcherDictionaryService: ResearcherDictionaryService,
  ) {}

  /**
   * @param copiedParts for a duplicate only: the original's configured parts, so the copy keeps the wave files the
   * original chose from (FDPG-32), as the original does after a new release
   */
  async create(
    createProposalDto: ProposalCreateDto,
    user: IRequestUser,
    copiedParts: ConfiguredDataSourcePart[] = [],
  ): Promise<ProposalGetDto> {
    refuseNewLegacyDife(createProposalDto);
    const createdProposal = new this.proposalModel(createProposalDto) as ProposalDocument;
    await this.checkConfiguredDataSources(createdProposal, [], false, copiedParts);
    refuseConfiguredHandInOutsidePageNine([createdProposal], null, createdProposal.status);
    await this.checkConfiguredAnswers(createdProposal, false, copiedParts.length > 0);
    this.keepServerOwnedRegisterInfo(createdProposal.registerInfo, false);
    // Only "Register Project" makes a copy, and it does not use create. A proposal made here (also a
    // duplicate of a copied registration) is never linked to an original project.
    if (createdProposal.registerInfo) {
      createdProposal.registerInfo.originalProposalId = undefined;
      createdProposal.registerInfo.originalProposalStatus = undefined;
    }
    createdProposal.version = { mayor: 0, minor: 0 };
    createdProposal.ownerId = user.userId;
    createdProposal.ownerName = user.fullName;
    createdProposal.owner = getOwner(user);
    createdProposal.formVersion = await this.proposalFormService.getCurrentVersion();

    addHistoryItemForStatus(createdProposal, user);
    await this.statusChangeService.handleEffects(createdProposal, null, user);

    const saveResult = await createdProposal.save();
    if (saveResult.status !== ProposalStatus.Draft) {
      await this.eventEngineService.handleProposalStatusChange(saveResult);
    }

    const plain = saveResult.toObject();
    this.addParticipatingScientistIndicator(plain, user);
    return plainToClass(ProposalGetDto, plain, {
      strategy: 'excludeAll',
      groups: [ProposalValidation.IsOutput],
      selectedDataSources: [...(saveResult.selectedDataSources ? saveResult.selectedDataSources : [])],
    } as ClassTransformOptions);
  }

  /**
   * Page 1's rules for configured data sources, checked on the server (FDPG-26, PHASE1-RULES decision 1). An
   * application holds MII as today or exactly one configured data source, never both; registering forms take none
   * in delivery A. A configured data source joins an application only while researchers can choose it, and with its
   * released form version, which never changes afterwards. One that was paused stays in applications that hold it.
   * The variables chosen from a Method B data dictionary are checked against its released wave files (FDPG-32).
   * @param proposal the application as it will be saved
   * @param storedParts the configured parts it held before this change; empty for a new application
   * @param handIn whether this change hands the application in
   * @param copiedParts a duplicate's original parts: their wave selections count as held, their form version does not
   */
  private async checkConfiguredDataSources(
    proposal: ProposalDocument,
    storedParts: ConfiguredDataSourcePart[] = [],
    handIn = false,
    copiedParts: ConfiguredDataSourcePart[] = [],
  ): Promise<void> {
    const parts = proposal.configuredDataSources ?? [];
    if (!parts.length) {
      return;
    }
    if (parts.length > 1) {
      throw new BadRequestException('An application holds at most one configured data source');
    }
    if (proposal.selectedDataSources?.length) {
      throw new BadRequestException(
        'An application holds either MII or one configured data source; it cannot combine them',
      );
    }
    if (proposal.type === ProposalType.RegisteringForm) {
      throw new BadRequestException('A registering form cannot take a configured data source');
    }

    const [part] = parts;
    part.key = normalizeDataSourceKey(part.key);
    const stored = storedParts.find((storedPart) => storedPart.key === part.key);
    if (stored) {
      part.formVersion = stored.formVersion;
      // Server-owned, written by the page-3 upload route alone: a saved application never carries it.
      part.variableFile = stored.variableFile;
    } else {
      part.variableFile = undefined;
      const formVersion = await this.dataSourceConfigService.findOfferedFormVersion(part.key);
      if (formVersion === undefined) {
        throw new BadRequestException(`The data source ${part.key} cannot be chosen for a new application`);
      }
      part.formVersion = formVersion;
    }
    const held = stored ?? copiedParts.find((copiedPart) => normalizeDataSourceKey(copiedPart.key) === part.key);
    part.dataHolderIds = await this.checkChosenDataHolders(part, held);
    part.waveSelections = await this.researcherDictionaryService.checkSelections(
      part.key,
      part.waveSelections,
      held?.waveSelections,
      handIn,
    );
  }

  /** FDPG-6: the statements of each configured data-source part, from the released form version the part holds. */
  private async dataSourceStatementsOf(
    parts: readonly { key: string; formVersion: number }[],
  ): Promise<IDataSourceStatements[]> {
    const forms = await Promise.all(
      parts.map((part) => this.formDefinitionService.getReleasedVersion(part.key, part.formVersion)),
    );
    return forms.map((form, index) => ({
      key: parts[index].key,
      formVersion: parts[index].formVersion,
      statements: (form.statements ?? []).map(({ statementId, text }) => ({
        statementId,
        text: { de: text?.de, en: text?.en },
      })),
    }));
  }

  /**
   * The data holders a researcher chose for a configured data source (FDPG-26). None chosen means "All data
   * holders". Only the data source's own data holders are accepted, plus those the part already held, so a data
   * holder removed later never blocks a save. A data source with one data holder offers no choice, so none is kept.
   * @param held the part as stored before this change, or a duplicate's original part
   */
  private async checkChosenDataHolders(
    part: ConfiguredDataSourcePart,
    held: ConfiguredDataSourcePart | undefined,
  ): Promise<string[] | undefined> {
    const chosen = [...new Set(part.dataHolderIds ?? [])];
    if (!chosen.length) {
      return undefined;
    }
    const config = await this.dataSourceConfigService.findByKey(part.key);
    const own = new Set([config?.firstDataHolderId, ...(config?.dataHolderIds ?? [])].filter(Boolean));
    const alreadyHeld = new Set(held?.dataHolderIds ?? []);
    if (chosen.some((id) => !own.has(id) && !alreadyHeld.has(id))) {
      throw new BadRequestException(`A chosen data holder does not hold the data source ${part.key}`);
    }
    return own.size > 1 || alreadyHeld.size > 0 ? chosen : undefined;
  }

  /**
   * The answers of the configured data-source part, checked on the server against the form version the part
   * holds (FDPG-7, FDPG-10, NF-A18). Every save checks their shape; the hand-in on page 9 also requires every
   * required question, every basic field the data source made required, and drops the answers of hidden
   * follow-up questions (FDPG-11). The free-text answer of page 3 is checked with them: its length on every
   * save, and at the hand-in that it is there when the data source asks for it.
   * @param requireComplete true for the hand-in
   * @param isDuplicate true for a duplicate: it takes the newest form version, so the original's answers that this
   *   version no longer takes are left out
   */
  private async checkConfiguredAnswers(
    proposal: ProposalDocument,
    requireComplete: boolean,
    isDuplicate = false,
  ): Promise<void> {
    for (const part of proposal.configuredDataSources ?? []) {
      const answers = await this.formDefinitionService.checkConfiguredAnswers(part, {
        requireComplete,
        application: requireComplete ? (proposal.toObject?.() ?? proposal) : undefined,
        ...(isDuplicate ? { dropUnfit: true } : {}),
      });
      if (requireComplete || isDuplicate) {
        part.answers = answers;
      }
      part.variableText = await this.variablesSettingsService.checkText(part, requireComplete);
    }
  }

  /**
   * Writes or clears the page-3 marked file of one configured part, and nothing else, in one atomic update
   * (S4). The application is never saved as a whole here, so a save of the wizard that runs at the same time
   * neither fails on it nor is overwritten by it.
   * @param editableStatuses the statuses in which the file may change; checked in the same update
   * @returns the file the part held before, or `null` when the application left those statuses or no longer
   *   holds the part
   */
  async replaceVariableFile(
    proposalId: string,
    key: string,
    variableFile: ConfiguredVariableFile | undefined,
    editableStatuses: readonly ProposalStatus[],
  ): Promise<{ previous?: ConfiguredVariableFile } | null> {
    const before = await this.proposalModel
      .findOneAndUpdate(
        { _id: proposalId, status: { $in: editableStatuses }, configuredDataSources: { $elemMatch: { key } } },
        variableFile
          ? { $set: { 'configuredDataSources.$.variableFile': variableFile, updatedAt: new Date() } }
          : { $unset: { 'configuredDataSources.$.variableFile': 1 }, $set: { updatedAt: new Date() } },
        { new: false, projection: { configuredDataSources: 1 } },
      )
      .lean();
    if (!before) {
      return null;
    }
    const part = (before.configuredDataSources ?? []).find((candidate) => candidate.key === key);
    return { previous: part?.variableFile ?? undefined };
  }

  /**
   * The wizard's save carries the marked file it loaded, because the parts are written as a whole. A file the
   * upload route wrote after that load must not be overwritten by it (S4): the save then finds no document and
   * answers 409, and the wizard's next save starts from the current state.
   */
  private guardVariableFiles(proposal: ProposalDocument, storedParts: ConfiguredDataSourcePart[]): void {
    const guarded = storedParts.filter((stored) =>
      (proposal.configuredDataSources ?? []).some((part) => part.key === stored.key),
    );
    if (!guarded.length) {
      return;
    }
    proposal.$where = {
      $and: guarded.map((stored) => ({
        configuredDataSources: {
          $elemMatch: {
            key: stored.key,
            'variableFile.blobName': stored.variableFile?.blobName ?? { $exists: false },
          },
        },
      })),
    };
  }

  /** True when a part's marked file is no longer the one the save loaded. */
  private async hasVariableFileChanged(proposalId: string, storedParts: ConfiguredDataSourcePart[]): Promise<boolean> {
    if (!storedParts.length) {
      return false;
    }
    const current = await this.proposalModel.findById(proposalId, { configuredDataSources: 1 }).lean();
    return storedParts.some((stored) => {
      const part = (current?.configuredDataSources ?? []).find((candidate) => candidate.key === stored.key);
      return part?.variableFile?.blobName !== stored.variableFile?.blobName;
    });
  }

  // Only RegistrationFormCopyService marks a registration as copied, so the
  // value a request body sends is replaced by the server-owned one.
  private keepServerOwnedRegisterInfo(
    registerInfo: { isInternalRegistration?: boolean } | undefined,
    isInternalRegistration: boolean,
  ): void {
    if (registerInfo) {
      registerInfo.isInternalRegistration = isInternalRegistration;
    }
  }

  async findDocument(
    proposalId: string,
    user: IRequestUser,
    projection?: Record<string, number>,
    willBeModified?: boolean,
    modificationContext?: ModificationContext,
  ): Promise<ProposalDocument> {
    let dbProjection: Record<string, number> = {};

    if (projection === undefined) {
      // Use exclusion projection (only exclude reports.content)
      dbProjection['reports.content'] = 0;
    } else {
      // When projection is provided, start with it
      dbProjection = { ...projection };

      // Add role-specific fields for access validation
      if ([Role.DizMember, Role.UacMember].includes(user.singleKnownRole)) {
        dbProjection.owner = 1;
        dbProjection.projectResponsible = 1;
        dbProjection.locationConditionDraft = 1;
        dbProjection.conditionalApprovals = 1;
        dbProjection.openDizChecks = 1;
        dbProjection.dizApprovedLocations = 1;
        dbProjection.openDizConditionChecks = 1;
        dbProjection.uacApprovedLocations = 1;
        dbProjection.signedContracts = 1;
        dbProjection.requestedButExcludedLocations = 1;
        dbProjection.additionalLocationInformation = 1;
        dbProjection.contractAcceptedByResearcher = 1;
        dbProjection.contractRejectedByResearcher = 1;
      } else {
        dbProjection.owner = 1;
        dbProjection.projectResponsible = 1;
        dbProjection.participants = 1;
        dbProjection.deadlines = 1;
        dbProjection.selectedDataSources = 1;
        dbProjection.dataDelivery = 1;
      }

      // Only add type when using inclusion projection
      dbProjection.type = 1;
    }

    const proposal = await this.proposalModel.findById(proposalId, dbProjection);

    if (proposal) {
      const userLocationDoc = await this.locationService.findById(user.miiLocation);
      const userLocation = userLocationDoc?.toObject() as Location;
      validateProposalAccess(proposal, user, userLocation, willBeModified, modificationContext);
      if (willBeModified && modificationContext !== ModificationContext.Delete) {
        refuseWriteToLegacyDife(proposal, user);
      }
      return proposal;
    } else {
      throw new NotFoundException();
    }
  }

  async find(proposalId: string, user: IRequestUser): Promise<ProposalGetDto> {
    const document = await this.findDocument(proposalId, user);
    const plain = document.toObject();
    this.addParticipatingScientistIndicator(plain, user);
    const userGroups = convertUserToGroups(user);
    const result = plainToClass(ProposalGetDto, plain, {
      strategy: 'excludeAll',
      groups: [...userGroups, ProposalValidation.IsOutput, user.singleKnownRole],
      selectedDataSources: [...(document.selectedDataSources ? document.selectedDataSources : [])],
    } as ClassTransformOptions);

    return result;
  }

  async findAll(sortOrder: SortOrderDto, panelQuery: PanelQuery, user: IRequestUser): Promise<ProposalGetListDto[]> {
    const filter = getProposalFilter(panelQuery, user);
    const results = await this.proposalModel.find(filter, null, {
      sort: {
        [sortOrder.sortBy ?? '_id']: sortOrder.order ?? 1,
      },
      projection: GetListProjection,
    });

    return results.map((result: unknown) => new ProposalGetListDto(result as IProposalGetListSchema, user));
  }

  async update(proposalId: string, updateProposalDto: ProposalUpdateDto, user: IRequestUser): Promise<ProposalGetDto> {
    validateMatchingId(proposalId, updateProposalDto._id);
    // The ticked statements are not part of the application; only their confirmation is stored (FDPG-6).
    const finalCheck = updateProposalDto.finalCheck;
    delete updateProposalDto.finalCheck;

    const toBeUpdated = await this.findDocument(proposalId, user, undefined, true);
    refuseNewLegacyDife(updateProposalDto, toBeUpdated);
    const storedConfiguredParts = [...(toBeUpdated.configuredDataSources ?? [])];
    const oldStatus = toBeUpdated.status;
    const isStatusChange = updateProposalDto.status !== oldStatus;
    const isReturn = isReturnFromFinished(oldStatus, updateProposalDto.status);
    let confirmedFinalCheck: IConfirmedFinalCheck | undefined;
    let isConfiguredHandInNow = false;

    if (isStatusChange) {
      validateStatusChange(toBeUpdated, updateProposalDto.status, user);
      // FDPG-6: an application to a configured data source is handed in on page 9 with every statement ticked.
      if (isConfiguredHandIn([toBeUpdated, updateProposalDto], oldStatus, updateProposalDto.status)) {
        isConfiguredHandInNow = true;
      }
    }

    // Without registerInfo in the body the merge would clear it and turn a copied
    // registration into a form registration, so a copy keeps its stored registerInfo.
    if (toBeUpdated.registerInfo?.isInternalRegistration === true && !updateProposalDto.registerInfo) {
      delete updateProposalDto.registerInfo;
    }
    this.keepServerOwnedRegisterInfo(
      updateProposalDto.registerInfo,
      toBeUpdated.registerInfo?.isInternalRegistration ?? false,
    );
    mergeProposal(toBeUpdated, updateProposalDto);
    await this.checkConfiguredDataSources(toBeUpdated, storedConfiguredParts, isConfiguredHandInNow);
    await this.checkConfiguredAnswers(toBeUpdated, isConfiguredHandInNow);
    if (isConfiguredHandInNow) {
      // FDPG-6: the shared statements and those of each chosen data source's form version, every one ticked.
      confirmedFinalCheck = await this.guideService.confirmFinalCheck(
        finalCheck,
        await this.dataSourceStatementsOf(toBeUpdated.configuredDataSources ?? []),
      );
    }

    // If FDPG edits a Published registering form that was Synced, mark it as OutOfSync
    const isFdpg = user.roles.includes(Role.FdpgMember) || user.roles.includes(Role.DataSourceMember);
    if (
      isFdpg &&
      !isStatusChange &&
      toBeUpdated.type === ProposalType.RegisteringForm &&
      toBeUpdated.status === ProposalStatus.Published &&
      toBeUpdated.registerInfo?.syncStatus === SyncStatus.Synced
    ) {
      toBeUpdated.registerInfo.syncStatus = SyncStatus.OutOfSync;
    }

    await this.statusChangeService.handleEffects(toBeUpdated, oldStatus, user);
    addFinalCheckConfirmation(toBeUpdated, confirmedFinalCheck, user);
    addHistoryItemForStatus(toBeUpdated, user, oldStatus);

    this.guardVariableFiles(toBeUpdated, storedConfiguredParts);
    let saveResult: ProposalDocument;
    try {
      saveResult = await toBeUpdated.save();
    } catch (error) {
      const missed =
        error instanceof MongooseError.DocumentNotFoundError || error instanceof MongooseError.VersionError;
      if (missed && (await this.hasVariableFileChanged(proposalId, storedConfiguredParts))) {
        throw new ConflictException(
          'The marked file on page 3 changed while this application was saved. Nothing was saved; save again.',
        );
      }
      throw error;
    }

    if (isStatusChange) {
      if (!isReturn) {
        await this.eventEngineService.handleProposalStatusChange(saveResult);
      }

      await this.statusChangeService.updateLinkedRegistration(saveResult);

      const isApprovalToPublished =
        oldStatus === ProposalStatus.FdpgCheck &&
        saveResult.status === ProposalStatus.Published &&
        saveResult.type === ProposalType.RegisteringForm;

      if (isApprovalToPublished) {
        this.logger.log(`Auto-syncing registering form ${proposalId} on approval`);
        try {
          await this.proposalSyncService.syncProposal(proposalId, user);
          this.logger.log(`Auto-sync completed successfully for proposal ${proposalId}`);
        } catch (error) {
          this.logger.error(`Auto-sync failed for proposal ${proposalId}: ${error.message}`);
        }
      }
    }

    const plain = saveResult.toObject();

    this.addParticipatingScientistIndicator(plain, user);
    return plainToClass(ProposalGetDto, plain, {
      strategy: 'excludeAll',
      groups: [ProposalValidation.IsOutput],
      selectedDataSources: [...(saveResult.selectedDataSources ? saveResult.selectedDataSources : [])],
    } as ClassTransformOptions);
  }

  async delete(proposalId: string, user: IRequestUser): Promise<void> {
    const document = await this.findDocument(
      proposalId,
      user,
      { uploads: 1, reports: 1, owner: 1, status: 1, registerInfo: 1, type: 1, configuredDataSources: 1 },
      true,
      ModificationContext.Delete,
    );
    await this.sharedService.deleteProposalWithDependencies(document, user);
  }

  async duplicate(proposalId: string, user: IRequestUser): Promise<ProposalGetDto> {
    const proposal = await this.findDocument(proposalId, user);
    proposal.status = ProposalStatus.Draft;
    const plain = proposal.toObject();
    const toBeSaved = plainToClass(ProposalCreateDto, plain, { strategy: 'excludeAll' });

    // An application to a configured data source without an abbreviation is copied without one (FDPG-7).
    if (hasText(proposal.projectAbbreviation)) {
      // Determine duplicate number
      let i = 0;

      do {
        i++;
      } while (
        !(await this.checkUnique({
          projectAbbreviation: `${proposal.projectAbbreviation}-Copy(${i})`,
        }))
      );

      toBeSaved.projectAbbreviation = `${proposal.projectAbbreviation}-Copy(${i})`;
    }

    return this.create(toBeSaved, user, plain.configuredDataSources ?? []);
  }

  async checkUnique(checkUniqueProposalDto: CheckUniqueProposalDto, id?: string): Promise<boolean> {
    // An empty abbreviation is never stored, so it clashes with none (FDPG-7). Without this, the query would lose
    // its only condition and find any application.
    if (!hasText(checkUniqueProposalDto.projectAbbreviation)) {
      return true;
    }
    const queryFilter: Partial<Record<keyof Proposal, any>> = {
      ...checkUniqueProposalDto,
    };
    if (id) {
      queryFilter._id = { $ne: id };
    }
    const exists = await this.proposalModel.exists(queryFilter);
    return !exists;
  }

  async getStatistics(user: IRequestUser): Promise<{
    panels: Record<PanelQuery, { critical: number; high: number; medium: number; low: number; total: number }>;
    total: number;
  }> {
    const calculatePriorityCounts = (proposals: Array<{ priority?: string; dueDateForStatus?: Date | string }>) => {
      const counts = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        total: proposals.length,
      };

      proposals.forEach((proposal) => {
        if (proposal.dueDateForStatus) {
          const dueDate = new Date(proposal.dueDateForStatus);
          const now = new Date();
          const diffTime = dueDate.getTime() - now.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          if (diffDays < 0) {
            counts.critical++;
          } else {
            counts.high++;
          }
        } else {
          counts.low++;
        }
      });

      return counts;
    };

    const panelQueries = this.getPanelQueriesForUser(user);

    const panelResults = await Promise.all(
      panelQueries.map(async (panelQuery) => {
        try {
          const filter = getProposalFilter(panelQuery, user);
          const proposals = await this.proposalModel.find(filter, { dueDateForStatus: 1 }).lean();
          return {
            panelQuery,
            counts: calculatePriorityCounts(proposals),
          };
        } catch (error) {
          this.logger.warn(`Failed to get statistics for panel ${panelQuery}: ${error.message}`);
          return {
            panelQuery,
            counts: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
          };
        }
      }),
    );

    const panels = {} as Record<
      PanelQuery,
      { critical: number; high: number; medium: number; low: number; total: number }
    >;
    let total = 0;

    panelResults.forEach(({ panelQuery, counts }) => {
      panels[panelQuery as PanelQuery] = counts;
      total += counts.total;
    });

    return {
      panels,
      total,
    };
  }

  private getPanelQueriesForUser(user: IRequestUser): PanelQuery[] {
    switch (user.singleKnownRole) {
      case Role.Researcher:
      case Role.RegisteringMember:
        return researcherAllowedQuery;

      case Role.FdpgMember:
      case Role.DataSourceMember:
        return fdpgAllowedQuery;

      case Role.DizMember:
        return dizAllowedQuery;

      case Role.UacMember:
        return uacAllowedQuery;

      case Role.DataManagementOffice:
        return [PanelQuery.DmsPending, PanelQuery.DmsApproved];

      default:
        return [];
    }
  }

  private addParticipatingScientistIndicator(plain: Record<string, unknown>, user: IRequestUser) {
    const participants = plain.participants as Array<{ researcher?: { email?: string } }> | undefined;
    const projectResponsible = plain.projectResponsible as { researcher?: { email?: string } } | undefined;

    plain.isParticipatingScientist =
      (participants || []).filter((participant) => isSameEmail(participant.researcher?.email, user.email)).length > 0 ||
      isSameEmail(projectResponsible?.researcher?.email, user.email);
  }
}
