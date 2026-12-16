import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { plainToClass } from 'class-transformer';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { convertUserToGroups } from 'src/shared/utils/user-group.utils';
import { EventEngineService } from '../../event-engine/event-engine.service';
import { StorageService } from '../../storage/storage.service';
import { InitContractingDto } from '../dto/proposal/init-contracting.dto';
import { ProposalGetDto, ProposalMarkConditionAcceptedReturnDto } from '../dto/proposal/proposal.dto';
import { SetDizApprovalDto } from '../dto/set-diz-approval.dto';
import { SetUacApprovalDto } from '../dto/set-uac-approval.dto';
import { SignContractDto } from '../dto/sign-contract.dto';
import { UploadDto } from '../dto/upload.dto';
import { ProposalValidation } from '../enums/porposal-validation.enum';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { Proposal } from '../schema/proposal.schema';
import { UseCaseUpload } from '../enums/upload-type.enum';
import { addContractSign } from '../utils/add-contract-sign.util';
import {
  addDizApproval,
  addUacApprovalWithCondition,
  addDizConditionReview,
  addDizConditionApproval,
  addDizApprovalWithCondition,
} from '../utils/add-location-vote.util';
import {
  addHistoryItemForContractSign,
  addHistoryItemForDizApproval,
  addHistoryItemForDizConditionReviewApproval,
  addHistoryItemForRevertLocationVote,
  addHistoryItemForStatus,
  addHistoryItemForUacApproval,
  addHistoryItemForUacCondition,
  addHistoryItemForContractUpdate,
  addHistoryItemForContractSkipped,
  addHistoryItemForLocationProjectComponentsChange,
} from '../utils/proposal-history.util';
import { addUpload, getBlobName } from '../utils/proposal.utils';
import { revertLocationVote } from '../utils/revert-location-vote.util';
import {
  getLocationAnswers,
  normaliseProjectComponentAnswer,
  PROJECT_COMPONENT_EDIT_STATUSES,
} from '../utils/project-components.util';
import { validateContractSign, validateContractSkip } from '../utils/validate-contract-sign.util';
import { validateStatusChange } from '../utils/validate-status-change.util';
import { validateUploadDeletion } from '../utils/validate-upload-deletion.util';
import {
  validateDizApproval,
  validateDizConditionApproval,
  validateRevertLocationVote,
  validateUacApproval,
} from '../utils/validate-vote.util';
import { ProposalCrudService } from './proposal-crud.service';
import { ProposalUploadService } from './proposal-upload.service';
import { StatusChangeService } from './status-change.service';
import { SetDizConditionApprovalDto } from '../dto/set-diz-condition-approval.dto';
import { SkipContractDto } from '../dto/skip-contract.dto';
import { SetLocationProjectComponentsDto } from '../dto/set-location-project-components.dto';
import { addContractSkip } from '../utils/add-contract-skip.util';
import { validateLocations } from 'src/modules/location/util/validate-location.util';
import { LocationService } from 'src/modules/location/service/location.service';

@Injectable()
export class ProposalContractingService {
  constructor(
    private proposalCrudService: ProposalCrudService,
    private eventEngineService: EventEngineService,
    private storageService: StorageService,
    private statusChangeService: StatusChangeService,
    private proposalUploadService: ProposalUploadService,
    private locationService: LocationService,
  ) {}

  async setDizApproval(proposalId: string, vote: SetDizApprovalDto, user: IRequestUser): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);

    validateDizApproval(toBeUpdated, user);
    addDizApproval(toBeUpdated, user, vote);
    addHistoryItemForDizApproval(toBeUpdated, user, vote.value);

    const saveResult = await toBeUpdated.save();
    await this.eventEngineService.handleProposalDizApproval(saveResult, vote.value, user.miiLocation);
  }

  async setUacApproval(
    proposalId: string,
    vote: SetUacApprovalDto,
    file: Express.Multer.File,
    user: IRequestUser,
  ): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);

    validateUacApproval(toBeUpdated, user);
    const hasCondition = vote.value && (!!file?.buffer || this.isValidConditionReason(vote.conditionReasoning));

    const upload: UploadDto | undefined = await (async () => {
      if (!!file?.buffer) {
        const blobName = getBlobName(toBeUpdated.id, UseCaseUpload.ContractCondition);
        const scan = await this.storageService.uploadFile(blobName, file, user, UseCaseUpload.ContractCondition);
        const upload = new UploadDto(blobName, file, UseCaseUpload.ContractCondition, user, scan);
        addUpload(toBeUpdated, upload);
        return upload;
      } else {
        return;
      }
    })();

    addUacApprovalWithCondition(toBeUpdated, user, vote, upload, vote.conditionReasoning);
    addHistoryItemForUacApproval(toBeUpdated, user, vote.value, hasCondition);

    const saveResult = await toBeUpdated.save();
    await this.eventEngineService.handleProposalUacApproval(saveResult, vote.value, user.miiLocation);
  }

  async dizConditionApproval(proposalId: string, vote: SetDizConditionApprovalDto, user: IRequestUser): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);

    validateDizConditionApproval(toBeUpdated, user);
    // Before the vote utils run: they remove the location's current answer, which the selection rules need.
    this.normaliseDizComponentAnswer(toBeUpdated, vote, user);
    const hasCondition = vote.value && this.isValidConditionReason(vote.conditionReasoning);

    if (hasCondition) {
      addDizApprovalWithCondition(toBeUpdated, user.miiLocation, vote, vote.conditionReasoning);
    } else {
      addDizConditionApproval(toBeUpdated, user, vote);
    }

    addHistoryItemForDizConditionReviewApproval(toBeUpdated, user, vote.value, hasCondition);

    await toBeUpdated.save();

    await this.eventEngineService.handleProposalSecondDizApproval(toBeUpdated, vote.value, user.miiLocation);
  }

  /**
   * A location changes its ticked project components and their patient numbers after handing in its answer.
   * Touches nothing else: not the vote, the condition, FDPG's acceptance or the signature (decisions D2, D3).
   * No event, e-mail or FDPG task (decision D4); the change shows in the history.
   */
  async setLocationProjectComponents(
    proposalId: string,
    dto: SetLocationProjectComponentsDto,
    user: IRequestUser,
  ): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);

    if (!PROJECT_COMPONENT_EDIT_STATUSES.includes(toBeUpdated.status)) {
      throw new ForbiddenException(
        'The project components of a location can only be changed during location check or contracting',
      );
    }

    const location = user.miiLocation;
    const isExcluded = (toBeUpdated.requestedButExcludedLocations ?? []).includes(location);
    const hasApproval =
      (toBeUpdated.uacApprovals ?? []).some((approval) => approval.location === location) ||
      (toBeUpdated.conditionalApprovals ?? []).some(
        (approval) => approval.location === location && !(approval.reviewedAt && !approval.isAccepted),
      );
    if (isExcluded || !hasApproval) {
      throw new ForbiddenException('The location has no approval to change');
    }

    // No change after FDPG has accepted the condition or after the location has signed (decisions D2, D3).
    const answers = getLocationAnswers(toBeUpdated, location);
    const isConditionAccepted = (toBeUpdated.conditionalApprovals ?? []).some(
      (approval) => approval.location === location && approval.isAccepted && approval.reviewedAt,
    );
    const hasSigned =
      (toBeUpdated.signedContracts ?? []).includes(location) || answers.some((answer) => answer.isContractSigned);
    if (isConditionAccepted || hasSigned) {
      throw new ForbiddenException("The location's answer can no longer be changed");
    }

    const { projectComponentIds, projectComponentDataAmounts } = normaliseProjectComponentAnswer(
      toBeUpdated,
      location,
      dto.projectComponentDataAmounts,
      answers[0]?.dataAmount,
    );

    const isUnchanged = answers.every(
      (answer) =>
        Array.isArray(answer.projectComponentDataAmounts) &&
        answer.projectComponentDataAmounts.length === projectComponentDataAmounts.length &&
        answer.projectComponentDataAmounts.every(
          (stored, index) =>
            String(stored.projectComponentId) === projectComponentDataAmounts[index].projectComponentId &&
            stored.dataAmount === projectComponentDataAmounts[index].dataAmount,
        ) &&
        (answer.projectComponentIds ?? []).map(String).join() === projectComponentIds.join(),
    );
    if (isUnchanged) {
      return;
    }

    answers.forEach((answer) => {
      answer.projectComponentIds = projectComponentIds;
      answer.projectComponentDataAmounts = projectComponentDataAmounts;
    });
    addHistoryItemForLocationProjectComponentsChange(toBeUpdated, user);

    await toBeUpdated.save();
  }

  async revertLocationVote(proposalId: string, location: string, user: IRequestUser): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);
    validateRevertLocationVote(toBeUpdated, location, user);

    await revertLocationVote(toBeUpdated, location, user, this.proposalUploadService);
    addHistoryItemForRevertLocationVote(toBeUpdated, user, location);

    await toBeUpdated.save();
  }

  async initContracting(
    proposalId: string,
    file: Express.Multer.File,
    locations: InitContractingDto,
    user: IRequestUser,
    fileType: UseCaseUpload.ContractDraft | UseCaseUpload.SkipContract = UseCaseUpload.ContractDraft,
  ): Promise<void> {
    const locationList = locations.locations;
    if (locationList.length > 0) {
      const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);
      const oldStatus = toBeUpdated.status;

      const throwValidation = toBeUpdated.status !== ProposalStatus.LocationCheck;
      validateStatusChange(toBeUpdated, ProposalStatus.Contracting, user, throwValidation);

      const blobName = getBlobName(toBeUpdated.id, fileType);
      const scan = await this.storageService.uploadFile(blobName, file, user, fileType);
      const upload = new UploadDto(blobName, file, fileType, user, scan);

      addUpload(toBeUpdated, upload);

      toBeUpdated.status = ProposalStatus.Contracting;
      await this.statusChangeService.handleEffects(toBeUpdated, oldStatus, user, locationList);
      addHistoryItemForStatus(toBeUpdated, user, oldStatus);
      const saveResult = await toBeUpdated.save();
      await this.eventEngineService.handleProposalStatusChange(saveResult);
    } else {
      const errorInfo = new ValidationErrorInfo({
        constraint: 'hasLocation',
        message: 'No Location assigned',
        property: 'locations',
        code: BadRequestError.LocationNotAssignedToContract,
      });
      throw new ValidationException([errorInfo]);
    }
  }

  async updateContractDraft(
    proposalId: string,
    file: Express.Multer.File,
    uploadIdToBeReplaced: string,
    user: IRequestUser,
  ): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);

    if (toBeUpdated.status !== ProposalStatus.Contracting) {
      const errorInfo = new ValidationErrorInfo({
        constraint: 'notInContracting',
        message: 'Proposal is not in Contracting status',
        property: 'status',
        code: BadRequestError.NotInContractingStatus,
      });
      throw new ValidationException([errorInfo]);
    }

    // Whether the caller may remove the old draft is checked before anything is stored, so a refusal leaves no new
    // file behind (S11).
    const replaced = (toBeUpdated.uploads ?? []).find((stored) => stored._id.toString() === uploadIdToBeReplaced);
    if (replaced) {
      validateUploadDeletion(toBeUpdated, replaced, user);
    }

    // The replacement is stored before the old draft is removed: uploadFile rejects infected or
    // oversized files, and a refused replacement must leave the existing draft in place. Blob names
    // end in a uuid, so the new object never overwrites the one being replaced, and deleteUpload
    // resolves the old object by upload id.
    const blobName = getBlobName(toBeUpdated.id, UseCaseUpload.ContractDraft);
    const scan = await this.storageService.uploadFile(blobName, file, user, UseCaseUpload.ContractDraft);
    const upload = new UploadDto(blobName, file, UseCaseUpload.ContractDraft, user, scan);

    await this.proposalUploadService.deleteUpload(toBeUpdated, uploadIdToBeReplaced, user);

    addUpload(toBeUpdated, upload);
    addHistoryItemForContractUpdate(toBeUpdated, user);

    await toBeUpdated.save();
  }

  async signContract(
    proposalId: string,
    vote: SignContractDto,
    file: Express.Multer.File,
    user: IRequestUser,
  ): Promise<void> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);

    validateContractSign(toBeUpdated, user, vote, file);

    if (vote.value === true) {
      const uploadType =
        user.singleKnownRole === Role.Researcher ? UseCaseUpload.ResearcherContract : UseCaseUpload.LocationContract;
      const blobName = getBlobName(toBeUpdated.id, uploadType);
      const scan = await this.storageService.uploadFile(blobName, file, user, uploadType);
      const upload = new UploadDto(blobName, file, uploadType, user, scan);
      addUpload(toBeUpdated, upload);
    }

    addContractSign(toBeUpdated, vote, user);
    addHistoryItemForContractSign(toBeUpdated, user, vote.value);

    const saveResult = await toBeUpdated.save();
    await this.eventEngineService.handleProposalContractSign(saveResult, vote.value, user);
  }

  async skipContract(
    proposalId: string,
    dto: SkipContractDto,
    file: Express.Multer.File,
    user: IRequestUser,
  ): Promise<ProposalGetDto> {
    const { locations } = dto;

    if (!locations || locations.length < 1) {
      throw new BadRequestException('At least one location has to be given');
    }

    await this.initContracting(proposalId, file, { locations }, user, UseCaseUpload.SkipContract);

    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);
    validateContractSkip(toBeUpdated, file);

    await validateLocations(this.locationService, locations);

    addContractSkip(toBeUpdated, locations, user);
    addHistoryItemForContractSkipped(toBeUpdated, user);

    const saveResult = await toBeUpdated.save();
    await this.eventEngineService.handleProposalContractingSkip(saveResult);

    return plainToClass(ProposalGetDto, saveResult.toObject(), { groups: [ProposalValidation.IsOutput] });
  }

  async markUacConditionAsAccepted(
    proposalId: string,
    conditionId: string,
    isAccepted: boolean,
    user: IRequestUser,
  ): Promise<ProposalMarkConditionAcceptedReturnDto> {
    const toBeUpdated = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);
    const condition = toBeUpdated.conditionalApprovals.find((condition) => condition._id.toString() === conditionId);

    if (!condition) {
      throw new NotFoundException();
    }

    // Review only once
    if (condition.reviewedAt !== undefined) {
      throw new ForbiddenException('The condition is already reviewed');
    }

    addDizConditionReview(toBeUpdated, condition, isAccepted, user);
    addHistoryItemForUacCondition(toBeUpdated, user, isAccepted, condition.location);

    const saveResult = await toBeUpdated.save();
    const plain = saveResult.toObject();
    const userGroups = convertUserToGroups(user);
    return plainToClass(ProposalMarkConditionAcceptedReturnDto, plain, {
      strategy: 'excludeAll',
      groups: [...userGroups, ProposalValidation.IsOutput, user.singleKnownRole],
    });
  }

  /**
   * Sets the checked project components and their patient numbers on the vote. A positive answer on a project with
   * components must carry projectComponentDataAmounts; projectComponentIds is derived from it. A decline has none.
   */
  private normaliseDizComponentAnswer(proposal: Proposal, vote: SetDizConditionApprovalDto, user: IRequestUser): void {
    if (vote.value !== true) {
      vote.projectComponentIds = undefined;
      vote.projectComponentDataAmounts = undefined;
      return;
    }

    const hasComponents = (proposal.projectComponents ?? []).length > 0;
    if (!Array.isArray(vote.projectComponentDataAmounts) && (hasComponents || vote.projectComponentIds?.length > 0)) {
      throw new ValidationException([
        new ValidationErrorInfo({
          constraint: 'projectComponentDataAmountsRequired',
          message: 'Give the ticked project components with their patient numbers',
          property: 'projectComponentDataAmounts',
          code: BadRequestError.ProjectComponentSelectionInvalid,
        }),
      ]);
    }

    const { projectComponentIds, projectComponentDataAmounts } = normaliseProjectComponentAnswer(
      proposal,
      user.miiLocation,
      vote.projectComponentDataAmounts,
      vote.dataAmount,
    );
    vote.projectComponentIds = projectComponentIds;
    vote.projectComponentDataAmounts = projectComponentDataAmounts;
  }

  isValidConditionReason(input?: string): boolean {
    return typeof input === 'string' && input.trim() !== '';
  }
}
