import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest, IRequestUser } from 'src/shared/types/request-user.interface';
import { DataSourceConfigController } from '../data-source-config.controller';

describe('DataSourceConfigController', () => {
  const controller = new DataSourceConfigController();

  const requestWith = (dataSourceKeys?: string[]) =>
    ({
      user: { roles: [Role.DataSourceAdmin], singleKnownRole: Role.DataSourceAdmin, dataSourceKeys } as IRequestUser,
    }) as FdpgRequest;

  describe('getMine', () => {
    it("lists the account's data source keys without MII", () => {
      expect(controller.getMine(requestWith(['GEMTEX', 'MII', 'RKI_PANEL']))).toEqual([
        { key: 'GEMTEX' },
        { key: 'RKI_PANEL' },
      ]);
    });

    it('gives an empty list when the account has no keys', () => {
      expect(controller.getMine(requestWith(undefined))).toEqual([]);
    });
  });

  describe('getOne', () => {
    it('returns the key in upper case', () => {
      expect(controller.getOne(' gemtex ')).toEqual({ key: 'GEMTEX' });
    });
  });
});
