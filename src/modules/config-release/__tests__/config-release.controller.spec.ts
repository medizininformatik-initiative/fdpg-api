import { GUARDS_METADATA } from '@nestjs/common/constants';
import { DataSourceAccessGuard } from 'src/modules/auth/guards/data-source-access.guard';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { ConfigReleaseController } from '../config-release.controller';
import { ConfigReleaseService } from '../config-release.service';
import { ConfigReleaseStatus } from '../enum/config-release.enum';

describe('ConfigReleaseController', () => {
  const service = { findAll: jest.fn(), findById: jest.fn(), release: jest.fn(), sendBack: jest.fn() };
  const controller = new ConfigReleaseController(service as unknown as ConfigReleaseService);
  const request = { user: { userId: 'admin-fdpg' } } as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  it.each(['findAll', 'findOne'])('%s is readable by Admin and by a DataSourceAdmin', (handler) => {
    expect(Reflect.getMetadata(ROLES_KEY, ConfigReleaseController.prototype[handler])).toEqual([
      Role.Admin,
      Role.DataSourceAdmin,
    ]);
  });

  it.each(['findAll', 'findOne'])('%s runs the data source access guard, which fixes the selected role', (handler) => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, ConfigReleaseController.prototype[handler]) ?? [];
    expect(guards).toContain(DataSourceAccessGuard);
  });

  it.each(['release', 'sendBack'])('%s is Admin only: no other role decides a request', (handler) => {
    expect(Reflect.getMetadata(ROLES_KEY, ConfigReleaseController.prototype[handler])).toEqual([Role.Admin]);
  });

  it('passes each call on with the query, the id, the reason and the user', async () => {
    service.findAll.mockResolvedValue([]);
    service.findById.mockResolvedValue({ _id: 'r' });
    service.release.mockResolvedValue({ _id: 'r' });
    service.sendBack.mockResolvedValue({ _id: 'r' });

    await controller.findAll({ status: ConfigReleaseStatus.Pending }, request);
    await controller.findOne('r', request);
    await controller.release('r', request);
    await controller.sendBack('r', { reason: 'Zu wenig' }, request);

    expect(service.findAll).toHaveBeenCalledWith({ status: ConfigReleaseStatus.Pending }, request.user);
    expect(service.findById).toHaveBeenCalledWith('r', request.user);
    expect(service.release).toHaveBeenCalledWith('r', request.user);
    expect(service.sendBack).toHaveBeenCalledWith('r', 'Zu wenig', request.user);
  });
});
