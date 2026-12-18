import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest, IRequestUser } from 'src/shared/types/request-user.interface';
import { DataSourceConfigController } from '../data-source-config.controller';
import { DataSourceConfigService } from '../service/data-source-config.service';

describe('DataSourceConfigController', () => {
  const service = {
    findAll: jest.fn(),
    findForKeys: jest.fn(),
    findByKey: jest.fn(),
    getByKey: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    changeKey: jest.fn(),
    findAccountsWithKey: jest.fn(),
    setActive: jest.fn(),
  };
  const controller = new DataSourceConfigController(service as unknown as DataSourceConfigService);

  const requestAs = (singleKnownRole: Role, dataSourceKeys?: string[]) =>
    ({ user: { roles: [singleKnownRole], singleKnownRole, dataSourceKeys } as IRequestUser }) as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  describe('getAll', () => {
    it("asks for the DataSourceAdmin's keys without the built-in MII, DIFE included", async () => {
      service.findForKeys.mockResolvedValue([{ key: 'GEMTEX' }, { key: 'DIFE' }, { key: 'RKI_PANEL' }]);
      await expect(
        controller.getAll(requestAs(Role.DataSourceAdmin, ['GEMTEX', 'MII', 'DIFE', 'RKI_PANEL'])),
      ).resolves.toEqual([{ key: 'GEMTEX' }, { key: 'DIFE' }, { key: 'RKI_PANEL' }]);
      expect(service.findForKeys).toHaveBeenCalledWith(['GEMTEX', 'DIFE', 'RKI_PANEL']);
    });

    it('asks for no keys when the account has none', async () => {
      service.findForKeys.mockResolvedValue([]);
      await expect(controller.getAll(requestAs(Role.DataSourceAdmin))).resolves.toEqual([]);
      expect(service.findForKeys).toHaveBeenCalledWith([]);
    });

    it('gives Admin every record', async () => {
      service.findAll.mockResolvedValue([{ key: 'GEMTEX' }]);
      await expect(controller.getAll(requestAs(Role.Admin))).resolves.toEqual([{ key: 'GEMTEX' }]);
      expect(service.findForKeys).not.toHaveBeenCalled();
    });
  });

  it('lists every record for the FDPG office with its key, names, status and method only (FDPG-17)', async () => {
    const shown = { key: 'GEMTEX', shortName: 'GeMTeX', name: { en: 'GeMTeX' }, status: 'ACTIVE', variableMethod: 'A' };
    service.findAll.mockResolvedValue([{ ...shown, dataHolderIds: ['h1'], hubWithdrawnAt: new Date() }]);
    await expect(controller.getAll(requestAs(Role.FdpgMember))).resolves.toEqual([shown]);
  });

  describe('getOne', () => {
    it('gives a DataSourceAdmin the key in upper case while no record exists', async () => {
      service.findByKey.mockResolvedValue(null);
      await expect(controller.getOne(' gemtex ', requestAs(Role.DataSourceAdmin, ['GEMTEX']))).resolves.toEqual({
        key: 'GEMTEX',
      });
    });

    it('gives a DataSourceAdmin the record when it exists', async () => {
      service.findByKey.mockResolvedValue({ key: 'GEMTEX', shortName: 'GeMTeX' });
      await expect(controller.getOne('GEMTEX', requestAs(Role.DataSourceAdmin, ['GEMTEX']))).resolves.toEqual({
        key: 'GEMTEX',
        shortName: 'GeMTeX',
      });
    });

    it('asks for the record itself for Admin, so a missing record is "not found"', async () => {
      service.getByKey.mockResolvedValue({ key: 'GEMTEX' });
      await controller.getOne('GEMTEX', requestAs(Role.Admin));
      expect(service.getByKey).toHaveBeenCalledWith('GEMTEX');
      expect(service.findByKey).not.toHaveBeenCalled();
    });
  });

  describe('Admin routes of F1', () => {
    it('passes the edit, the key change, the accounts and the switch to the service', async () => {
      await controller.update('gemtex', { shortName: 'GeMTeX' });
      await controller.changeKey('gemtex', { key: 'GEMTEX_2' });
      await controller.getAccounts('gemtex');
      await controller.setActive('gemtex', { active: true });

      expect(service.update).toHaveBeenCalledWith('gemtex', { shortName: 'GeMTeX' });
      expect(service.changeKey).toHaveBeenCalledWith('gemtex', 'GEMTEX_2');
      expect(service.findAccountsWithKey).toHaveBeenCalledWith('gemtex');
      expect(service.setActive).toHaveBeenCalledWith('gemtex', true);
    });
  });
});
