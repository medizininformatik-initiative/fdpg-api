import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema } from 'mongoose';
import { Owner, OwnerSchema } from 'src/shared/schema/owner.schema';
import { Version, VersionSchema } from 'src/shared/schema/version.schema';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { ConditionalApproval, ConditionalApprovalSchema } from './sub-schema/conditional-approval.schema';
import { DeclineReason, DeclineReasonSchema } from './sub-schema/decline-reason.schema';
import { FdpgChecklist, FdpgChecklistSchema } from './sub-schema/fdpg-checklist.schema';
import { FdpgTask } from './sub-schema/fdpg-task.schema';
import { HistoryEvent, HistoryEventSchema } from './sub-schema/history-event.schema';
import { Participant, ParticipantSchema } from './sub-schema/participant.schema';
import { Publication, PublicationSchema } from './sub-schema/publication.schema';
import { ReportSchema, Report } from './sub-schema/report.schema';
import { RequestedData, RequestedDataSchema } from './sub-schema/requested-data.schema';
import { ScheduledEvent } from './sub-schema/scheduled-event.schema';
import { UacApproval, UacApprovalSchema } from './sub-schema/uac-approval.schema';
import { Upload, UploadSchema } from './sub-schema/upload.schema';
import { UserProject, UserProjectSchema } from './sub-schema/user-project.schema';
import { Applicant, ApplicantSchema } from './sub-schema/applicant.schema';
import { ProjectResponsible, ProjectResponsibleSchema } from './sub-schema/project-responsible.schema';
import { ProjectUser, ProjectUserSchema } from './sub-schema/project-user.schema';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import {
  AdditionalLocationInformation,
  AdditionalLocationInformationSchema,
} from './sub-schema/additional-location-information.schema';
import { DizDetails, DizDetailsSchema } from './sub-schema/diz-details.schema';
import { RegisterInfo, RegisterInfoSchema } from './sub-schema/register-info.schema';
import { defaultDueDateValues, DueDateEnum } from '../enums/due-date.enum';
import { ProposalType } from '../enums/proposal-type.enum';
import { addLocationPreSaveHook, Location } from 'src/modules/location/schema/location.schema';
import { InstituteSchema } from './sub-schema/participants/institute.schema';
import { AddresseesSchema } from './sub-schema/user-project/addressees.schema';
import { DataDelivery, DataDeliverySchema } from './sub-schema/data-delivery/data-delivery.schema';
import { SubDeliverySchema } from './sub-schema/data-delivery/sub-delivery.schema';
import { ProjectAssignee, ProjectAssigneeSchema } from './sub-schema/project-assignee.schema';
import { ProjectComponent, ProjectComponentSchema } from './sub-schema/project-component.schema';
import { FinalCheckConfirmation, FinalCheckConfirmationSchema } from './sub-schema/final-check-confirmation.schema';
import {
  ConfiguredDataSourcePart,
  ConfiguredDataSourcePartSchema,
} from './sub-schema/configured-data-source-part.schema';

export type ProposalDocument = Proposal & Document;

/**
 * The project abbreviation is unique among the applications that have one. An application to a configured data source
 * may leave it empty (FDPG-7); the partial filter keeps those out of the index, so any number of them can exist.
 * Replaces today's `projectAbbreviation_1`, which migration 024 drops.
 */
export const PROJECT_ABBREVIATION_INDEX = {
  keys: { projectAbbreviation: 1 },
  options: {
    name: 'projectAbbreviation_unique_when_set',
    unique: true,
    partialFilterExpression: { projectAbbreviation: { $gt: '' } },
  },
} as const;
@Schema()
export class Proposal {
  /** Unique where set (`PROJECT_ABBREVIATION_INDEX`). An application to a configured data source may have none (FDPG-7). */
  @Prop()
  projectAbbreviation: string;

  @Prop({ type: String, enum: PlatformIdentifier, default: PlatformIdentifier.Mii })
  platform: PlatformIdentifier;

  @Prop({ type: [String], enum: PlatformIdentifier, default: [] })
  selectedDataSources: PlatformIdentifier[];

  @Prop([ParticipantSchema])
  participants: Participant[];

  @Prop({ type: ApplicantSchema })
  applicant: Applicant;

  @Prop({ type: ProjectResponsibleSchema })
  projectResponsible: ProjectResponsible;

  @Prop({ type: ProjectUserSchema })
  projectUser: ProjectUser;

  @Prop({ type: UserProjectSchema })
  userProject: UserProject;

  @Prop({ type: RequestedDataSchema })
  requestedData: RequestedData;

  @Prop({ type: FdpgChecklistSchema })
  fdpgChecklist: FdpgChecklist;

  @Prop({ type: String, enum: ProposalStatus })
  status: ProposalStatus;

  @Prop({ type: Boolean, default: false })
  isLocked: boolean;

  @Prop({
    type: String,
    enum: ProposalType,
    default: ProposalType.ApplicationForm,
  })
  type: ProposalType;

  @Prop({
    type: RegisterInfoSchema,
    default: () => ({}),
  })
  registerInfo: RegisterInfo;

  @Prop({ type: String })
  registerFormId: string;

  @Prop({ type: Number, default: 0 })
  formVersion: number;

  @Prop({ type: OwnerSchema })
  owner: Owner;

  @Prop({ type: VersionSchema })
  version: Version;

  @Prop({ type: String, immutable: true })
  ownerId: string;

  @Prop()
  ownerName: string;

  @Prop({ type: [HistoryEventSchema], default: [] })
  history: HistoryEvent[];

  @Prop({ type: [UploadSchema], default: [] })
  uploads: Upload[];

  @Prop({ type: [PublicationSchema], default: [] })
  publications: Publication[];

  @Prop({ type: [AdditionalLocationInformationSchema], default: [] })
  additionalLocationInformation: AdditionalLocationInformation[];

  @Prop({ type: [DizDetailsSchema], default: [] })
  dizDetails: DizDetails[];

  @Prop({ type: [ReportSchema], default: [] })
  reports: Report[];

  @Prop({ type: Date, default: Date.now, immutable: true })
  createdAt: Date;

  @Prop({ type: Date, default: Date.now })
  updatedAt: Date;

  @Prop({ type: Date })
  submittedAt: Date;

  @Prop({ type: Date })
  dueDateForStatus: Date;

  @Prop({ type: Date })
  statusChangeToLocationCheckAt: Date;

  @Prop({ type: Date })
  statusChangeToLocationContractingAt: Date;

  // The status FINISHED_PROJECT was entered from. "Decline to finish Project" returns there.
  // Empty for projects finished before this field existed; they return to DATA_RESEARCH.
  @Prop({ type: String, enum: ProposalStatus })
  statusBeforeFinish?: ProposalStatus;

  // Legacy DIfE display (PHASE1-RULES decision 2)
  @Prop({ type: String, unique: true, sparse: true })
  dataSourceLocaleId: string;

  _id: string;

  // Task, Events & TODOs to query for
  @Prop()
  numberOfRequestedLocations: number;

  // UAC Approved locations after status change to CONTRACTING
  @Prop()
  numberOfApprovedLocations: number;

  // Signed contracts after status change to EXPECT_DATA_DELIVERY
  @Prop()
  numberOfSignedLocations: number;

  // FDPG Tasks --->
  // Count should match the count of task details array
  @Prop({ type: Number, default: 0 })
  openFdpgTasksCount: number;

  @Prop()
  openFdpgTasks: FdpgTask[];
  // FDPG Tasks <----

  // LOCATION Tasks --->
  // The following arrays should be used as a flow.
  // One location should only be in one state at the same time

  @Prop({ type: [String], default: [], ref: () => Location })
  openDizChecks: string[];

  @Prop({ type: [String], default: [], ref: () => Location })
  dizApprovedLocations: string[];

  @Prop({ type: [String], default: [], ref: () => Location })
  openDizConditionChecks: string[];

  @Prop({ type: [String], default: [], ref: () => Location })
  uacApprovedLocations: string[];

  @Prop({ type: [String], default: [], ref: () => Location })
  requestedButExcludedLocations: string[];

  @Prop({ type: [String], default: [], ref: () => Location })
  signedContracts: string[];
  // LOCATION Tasks <----

  // Conditional and UAC approval are stored additionally to the "flow-arrays" and are persistent
  @Prop([ConditionalApproval])
  locationConditionDraft: ConditionalApproval[];

  @Prop([ConditionalApproval])
  conditionalApprovals: ConditionalApproval[];

  @Prop([UacApproval])
  uacApprovals: UacApproval[];

  // Project components (FDPG-48). Absent until the project enters LOCATION_CHECK.
  @Prop({ type: [ProjectComponentSchema], default: undefined })
  projectComponents?: ProjectComponent[];

  // Parts of configured data sources (Phase 1, FDPG-7). Absent on MII and DIfE applications; no back-fill.
  @Prop({ type: [ConfiguredDataSourcePartSchema], default: undefined })
  configuredDataSources?: ConfiguredDataSourcePart[];

  // Final-check statements confirmed at each hand-in of an application to a configured data source (FDPG-6).
  // Absent on MII and DIfE applications; no back-fill.
  @Prop({ type: [FinalCheckConfirmationSchema], default: undefined })
  finalCheckConfirmations?: FinalCheckConfirmation[];

  // Reasons for Location to not participate
  @Prop({ type: [DeclineReasonSchema], default: [] })
  declineReasons: DeclineReason[];

  @Prop({ type: Number, default: 0 })
  totalPromisedDataAmount: number;

  @Prop({ type: Number, default: 0 })
  totalContractedDataAmount: number;

  @Prop({ type: Boolean, default: false })
  contractAcceptedByResearcher: boolean;

  @Prop({ type: Boolean, default: false })
  contractRejectedByResearcher: boolean;

  @Prop()
  contractRejectedByResearcherReason: string;

  @Prop({ type: Boolean, default: false })
  contractingSkipped: boolean;

  @Prop({ type: Boolean, default: false })
  isContractingComplete: boolean;

  @Prop({ type: Date })
  researcherSignedAt: Date;

  @Prop([ScheduledEvent])
  scheduledEvents: ScheduledEvent[];

  @Prop({ type: Number, default: 0 })
  migrationVersion?: number;

  @Prop()
  migrationError?: string;

  @Prop()
  fdpgCheckNotes?: string;

  @Prop({ type: Object, default: () => ({ ...defaultDueDateValues }) })
  deadlines: Record<DueDateEnum, Date | null>;

  @Prop({ type: DataDeliverySchema, default: null })
  dataDelivery?: DataDelivery | null;

  @Prop({ type: ProjectAssigneeSchema })
  projectAssignee?: ProjectAssignee;
}

let ProposalSchema: MongooseSchema = undefined;
const getProposalSchemaFactory = (LocationModel: Model<Location>) => {
  if (ProposalSchema) {
    return ProposalSchema;
  }

  ProposalSchema = SchemaFactory.createForClass(Proposal);

  ProposalSchema.pre<Proposal>('save', function (next) {
    this.updatedAt = new Date();
    next();
  });

  ProposalSchema.index(PROJECT_ABBREVIATION_INDEX.keys, PROJECT_ABBREVIATION_INDEX.options);

  // Indexes for get by user and sort by key. Will be used by Researcher
  ProposalSchema.index({ ownerId: 1, status: 1, _id: 1 });
  ProposalSchema.index({ ownerId: 1, status: 1, submittedAt: 1 });
  ProposalSchema.index({ ownerId: 1, status: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ ownerId: 1, status: 1, projectAbbreviation: 1 });

  // Participating Scientists
  ProposalSchema.index({ 'participants.researcher.email': 1, status: 1 });

  // Indexes for get by status and sort by key
  ProposalSchema.index({ status: 1, _id: 1 });
  ProposalSchema.index({ status: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, ownerName: 1 });

  // FDPG Member with tasks check
  ProposalSchema.index({ status: 1, openFdpgTasksCount: 1, _id: 1 });
  ProposalSchema.index({ status: 1, openFdpgTasksCount: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, openFdpgTasksCount: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, openFdpgTasksCount: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, openFdpgTasksCount: 1, ownerName: 1 });

  // Location Member
  ProposalSchema.index({ status: 1, openDizChecks: 1, _id: 1 });
  ProposalSchema.index({ status: 1, openDizChecks: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, openDizChecks: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, openDizChecks: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, openDizChecks: 1, ownerName: 1 });

  ProposalSchema.index({ status: 1, dizApprovedLocations: 1, _id: 1 });
  ProposalSchema.index({ status: 1, dizApprovedLocations: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, dizApprovedLocations: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, dizApprovedLocations: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, dizApprovedLocations: 1, ownerName: 1 });

  ProposalSchema.index({ status: 1, uacApprovedLocations: 1, _id: 1 });
  ProposalSchema.index({ status: 1, uacApprovedLocations: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, uacApprovedLocations: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, uacApprovedLocations: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, uacApprovedLocations: 1, ownerName: 1 });

  ProposalSchema.index({ status: 1, signedContracts: 1, _id: 1 });
  ProposalSchema.index({ status: 1, signedContracts: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, signedContracts: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, signedContracts: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, signedContracts: 1, ownerName: 1 });

  ProposalSchema.index({ status: 1, requestedButExcludedLocations: 1, _id: 1 });
  ProposalSchema.index({ status: 1, requestedButExcludedLocations: 1, submittedAt: 1 });
  ProposalSchema.index({ status: 1, requestedButExcludedLocations: 1, dueDateForStatus: 1 });
  ProposalSchema.index({ status: 1, requestedButExcludedLocations: 1, projectAbbreviation: 1 });
  ProposalSchema.index({ status: 1, requestedButExcludedLocations: 1, ownerName: 1 });

  addLocationPreSaveHook(
    ProposalSchema,
    [
      'openDizChecks',
      'dizApprovedLocations',
      'openDizConditionChecks',
      'uacApprovedLocations',
      'requestedButExcludedLocations',
      'signedContracts',
    ],
    LocationModel,
  );
  addLocationPreSaveHook(OwnerSchema, ['miiLocation'], LocationModel);
  addLocationPreSaveHook(InstituteSchema, ['miiLocation'], LocationModel);
  addLocationPreSaveHook(AddresseesSchema, ['desiredLocations'], LocationModel);
  addLocationPreSaveHook(HistoryEventSchema, ['location'], LocationModel);
  addLocationPreSaveHook(DizDetailsSchema, ['location'], LocationModel);
  addLocationPreSaveHook(DeclineReasonSchema, ['location'], LocationModel);
  addLocationPreSaveHook(ConditionalApprovalSchema, ['location'], LocationModel);
  addLocationPreSaveHook(UacApprovalSchema, ['location'], LocationModel);
  addLocationPreSaveHook(AdditionalLocationInformationSchema, ['location'], LocationModel);
  addLocationPreSaveHook(DataDeliverySchema, ['dataManagementSite'], LocationModel);
  addLocationPreSaveHook(SubDeliverySchema, ['location'], LocationModel);

  return ProposalSchema;
};

export { getProposalSchemaFactory };
