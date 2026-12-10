import { GUARDS_METADATA } from '@nestjs/common/constants';
import { DataSourceAccessGuard } from 'src/modules/auth/guards/data-source-access.guard';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { DataDictionaryController } from '../data-dictionary.controller';
import { DataDictionaryService } from '../service/data-dictionary.service';

describe('DataDictionaryController', () => {
  const service = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    upload: jest.fn(),
    discard: jest.fn(),
    requestRelease: jest.fn(),
  };
  const controller = new DataDictionaryController(service as unknown as DataDictionaryService);
  const request = { user: { userId: 'dsadmin-rki' } } as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  it.each(['findAll', 'findOne', 'upload', 'discard', 'requestRelease'])(
    '%s is for a DataSourceAdmin with the key and for Admin, through the data-source access guard',
    (handler) => {
      const method = DataDictionaryController.prototype[handler];
      expect(Reflect.getMetadata(ROLES_KEY, method)).toEqual([Role.DataSourceAdmin, Role.Admin]);
      expect(Reflect.getMetadata(GUARDS_METADATA, method)).toContain(DataSourceAccessGuard);
    },
  );

  it('passes each call on with the key, the id, the file and the user', async () => {
    const file = { originalname: 'panel.json' } as Express.Multer.File;
    service.findAll.mockResolvedValue([]);
    service.findOne.mockResolvedValue({ _id: 'f' });
    service.upload.mockResolvedValue({ _id: 'f' });
    service.requestRelease.mockResolvedValue({ _id: 'f' });

    await expect(controller.findAll('RKI_PANEL')).resolves.toEqual([]);
    await expect(controller.findOne('RKI_PANEL', 'f')).resolves.toEqual({ _id: 'f' });
    await expect(controller.upload('RKI_PANEL', file, request)).resolves.toEqual({ _id: 'f' });
    await controller.discard('RKI_PANEL', 'f');
    await expect(controller.requestRelease('RKI_PANEL', 'f', { changeNote: { en: 'note' } }, request)).resolves.toEqual(
      {
        _id: 'f',
      },
    );

    expect(service.findOne).toHaveBeenCalledWith('RKI_PANEL', 'f');
    expect(service.upload).toHaveBeenCalledWith('RKI_PANEL', file, request.user);
    expect(service.discard).toHaveBeenCalledWith('RKI_PANEL', 'f');
    expect(service.requestRelease).toHaveBeenCalledWith('RKI_PANEL', 'f', { en: 'note' }, request.user);
  });
});
