import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { ResearcherDictionaryController } from '../researcher-dictionary.controller';

describe('ResearcherDictionaryController', () => {
  const service = { findDictionary: jest.fn(), findFile: jest.fn() };
  const controller = new ResearcherDictionaryController(service as never);

  it('lists the released wave files of a data source', async () => {
    service.findDictionary.mockResolvedValue({ key: 'RKI_PANEL', waves: [] });
    await expect(controller.findDictionary('rki_panel')).resolves.toEqual({ key: 'RKI_PANEL', waves: [] });
    expect(service.findDictionary).toHaveBeenCalledWith('rki_panel');
  });

  it('opens one released file with its variables', async () => {
    service.findFile.mockResolvedValue({ _id: 'f', variables: [] });
    await expect(controller.findFile('RKI_PANEL', 'f')).resolves.toEqual({ _id: 'f', variables: [] });
    expect(service.findFile).toHaveBeenCalledWith('RKI_PANEL', 'f');
  });

  it.each(['findDictionary', 'findFile'] as const)(
    'lets every application role read %s, not DataSourceAdmin',
    (handler) => {
      const roles: Role[] = Reflect.getMetadata(ROLES_KEY, ResearcherDictionaryController.prototype[handler]);
      expect(roles).toContain(Role.Researcher);
      expect(roles).toContain(Role.FdpgMember);
      expect(roles).not.toContain(Role.DataSourceAdmin);
    },
  );
});
