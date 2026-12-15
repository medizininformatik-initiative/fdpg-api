import { ProposalStatus } from 'src/modules/proposal/enums/proposal-status.enum';
import { ProposalDocument } from 'src/modules/proposal/schema/proposal.schema';
import { Role } from '../enums/role.enum';
import { SharedService } from '../shared.service';
import { IRequestUser } from '../types/request-user.interface';

const OWNER = 'researcher-1';

const user = {
  userId: OWNER,
  roles: [Role.Researcher],
  singleKnownRole: Role.Researcher,
} as IRequestUser;

const proposal = (overrides: Partial<ProposalDocument> = {}) =>
  ({
    _id: 'proposal-1',
    owner: { id: OWNER },
    status: ProposalStatus.Draft,
    uploads: [{ blobName: 'proposal/p1/GENERAL_APPENDIX/one' }],
    reports: [{ uploads: [{ blobName: 'proposal/p1/REPORT_UPLOAD/two' }] }],
    deleteOne: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  }) as unknown as ProposalDocument;

describe('SharedService', () => {
  const commentModel = { deleteMany: jest.fn() };
  const storageService = { deleteManyBlobs: jest.fn() };
  const schedulerService = { cancelEventsForProposal: jest.fn() };
  const service = new SharedService(commentModel as never, storageService as never, schedulerService as never);

  beforeEach(() => {
    jest.clearAllMocks();
    commentModel.deleteMany.mockResolvedValue(undefined);
    storageService.deleteManyBlobs.mockResolvedValue(undefined);
    schedulerService.cancelEventsForProposal.mockResolvedValue(undefined);
  });

  it('removes the files of an application with the application itself', async () => {
    const document = proposal();

    await service.deleteProposalWithDependencies(document, user);

    expect(storageService.deleteManyBlobs).toHaveBeenCalledWith([
      'proposal/p1/GENERAL_APPENDIX/one',
      'proposal/p1/REPORT_UPLOAD/two',
    ]);
    expect(document.deleteOne).toHaveBeenCalled();
  });

  // The marked template of a configured data source is the researcher's own file and must not outlive the
  // application it belongs to.
  it('removes the marked template file of a configured data source as well', async () => {
    const document = proposal({
      configuredDataSources: [
        {
          key: 'GEMTEX',
          formVersion: 1,
          answers: {},
          variableFile: { blobName: 'proposal/p1/VARIABLE_SELECTION_FILE/three' },
        },
      ],
    } as unknown as Partial<ProposalDocument>);

    await service.deleteProposalWithDependencies(document, user);

    expect(storageService.deleteManyBlobs).toHaveBeenCalledWith([
      'proposal/p1/GENERAL_APPENDIX/one',
      'proposal/p1/REPORT_UPLOAD/two',
      'proposal/p1/VARIABLE_SELECTION_FILE/three',
    ]);
  });

  it('copes with a configured data source that holds no file', async () => {
    const document = proposal({
      uploads: [],
      reports: [],
      configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }],
    } as unknown as Partial<ProposalDocument>);

    await service.deleteProposalWithDependencies(document, user);

    expect(storageService.deleteManyBlobs).not.toHaveBeenCalled();
    expect(document.deleteOne).toHaveBeenCalled();
  });
});
