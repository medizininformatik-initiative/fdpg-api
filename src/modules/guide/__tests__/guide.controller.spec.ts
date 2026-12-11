import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { GuideController } from '../guide.controller';
import { GuideService } from '../guide.service';

describe('GuideController (FDPG-6)', () => {
  const service = {
    getCurrent: jest.fn(),
    getDraft: jest.fn(),
    saveDraft: jest.fn(),
    discardDraft: jest.fn(),
    deployDraft: jest.fn(),
  };
  const controller = new GuideController(service as unknown as GuideService);
  const request = { user: { userId: 'admin-1' } } as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  it.each(['getDraft', 'saveDraft', 'discardDraft', 'deployDraft'])(
    '%s is for Admin only: the FDPG office and DataSourceAdmins do not edit the guide',
    (handler) => {
      expect(Reflect.getMetadata(ROLES_KEY, GuideController.prototype[handler])).toEqual([Role.Admin]);
    },
  );

  it('lets every application role read the released version, but not a DataSourceAdmin', () => {
    const roles: Role[] = Reflect.getMetadata(ROLES_KEY, GuideController.prototype.getCurrent);
    expect(roles).toEqual(APPLICATION_ROLES);
    expect(roles).toContain(Role.Researcher);
    expect(roles).not.toContain(Role.DataSourceAdmin);
  });

  it('passes each call on, with the user for the writes', async () => {
    service.getCurrent.mockResolvedValue({ version: 1 });
    service.getDraft.mockResolvedValue({ problems: [] });
    service.saveDraft.mockResolvedValue({ problems: [] });
    service.deployDraft.mockResolvedValue({ version: 2 });
    const dto = { blocks: [], statements: [] };

    await expect(controller.getCurrent()).resolves.toEqual({ version: 1 });
    await expect(controller.getDraft()).resolves.toEqual({ problems: [] });
    await expect(controller.saveDraft(dto, request)).resolves.toEqual({ problems: [] });
    await expect(controller.discardDraft()).resolves.toBeUndefined();
    await expect(controller.deployDraft(request)).resolves.toEqual({ version: 2 });

    expect(service.saveDraft).toHaveBeenCalledWith(dto, request.user);
    expect(service.discardDraft).toHaveBeenCalled();
    expect(service.deployDraft).toHaveBeenCalledWith(request.user);
  });
});
