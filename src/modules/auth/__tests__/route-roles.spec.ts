import { GUARDS_METADATA } from '@nestjs/common/constants';
import * as fs from 'fs';
import * as path from 'path';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { DataSourceAccessGuard } from '../guards/data-source-access.guard';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { ProposalAccessGuard } from 'src/modules/proposal/guards/proposal-access.guard';

/**
 * FA-36: DataSourceAdmin reaches only the data-source configuration routes. Adding the role to the enum
 * must not widen any route that existed before it.
 */

const MODULES_DIR = path.join(__dirname, '..', '..');

const controllerFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : controllerFiles(full);
    }
    return entry.name.endsWith('.controller.ts') ? [full] : [];
  });

interface IRouteRoles {
  route: string;
  roles: Role[];
  guards: unknown[];
}

type ControllerClass = abstract new (...args: never[]) => object;

const routesOf = (controller: ControllerClass): IRouteRoles[] => {
  const classRoles: Role[] = Reflect.getMetadata(ROLES_KEY, controller) ?? [];
  const prototype = controller.prototype as Record<string, object>;
  return Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => {
      const handler = prototype[name];
      return {
        route: `${controller.name}.${name}`,
        roles: Reflect.getMetadata(ROLES_KEY, handler) ?? classRoles,
        guards: Reflect.getMetadata(GUARDS_METADATA, handler) ?? [],
      };
    });
};

describe('Route roles and DataSourceAdmin', () => {
  const routes: IRouteRoles[] = controllerFiles(MODULES_DIR).flatMap((file) =>
    Object.values(jest.requireActual<Record<string, unknown>>(file))
      .filter(
        (exported): exported is ControllerClass =>
          typeof exported === 'function' && /Controller$/.test((exported as ControllerClass).name),
      )
      .flatMap(routesOf),
  );

  it('finds the controllers', () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  it('APPLICATION_ROLES holds every role except DataSourceAdmin', () => {
    expect(APPLICATION_ROLES).not.toContain(Role.DataSourceAdmin);
    expect([...APPLICATION_ROLES, Role.DataSourceAdmin].sort()).toEqual(Object.values(Role).sort());
  });

  it('only the data-source configuration routes and the released guide name DataSourceAdmin', () => {
    const configurationControllers = [
      'DataSourceConfigController.',
      // FDPG-57: the page "Data holders" of a data source.
      'DataSourceHoldersController.',
      'FormDefinitionController.',
      // FDPG-6: a data source's notes (page 2) and statements (page 9) in its form editor.
      'FormGuideTextsController.',
      'DataDictionaryController.',
      'ConfigReleaseController.',
      'ConfigTemplateController.',
      'VariablesSettingsController.',
    ];
    const withRole = routes.filter((r) => r.roles.includes(Role.DataSourceAdmin)).map((r) => r.route);
    expect(withRole.length).toBeGreaterThan(0);
    // The released guide is what every researcher sees; "Preview as researcher" shows it as pages 2 and 9 (FDPG-17).
    // FDPG-6: the guide's pictures are read as the released guide is.
    expect(
      withRole.filter((route) => !configurationControllers.some((prefix) => route.startsWith(prefix))).sort(),
    ).toEqual(['GuideController.getCurrent', 'GuideController.getImage']);
  });

  it('the FDPG office reaches three guarded routes, all for reading: the list and the preview (FDPG-17)', () => {
    const office = routes
      .filter((r) => r.guards.includes(DataSourceAccessGuard) && r.roles.includes(Role.FdpgMember))
      .map((r) => r.route);
    // FDPG-6: the pictures of a data source's notes, which the preview shows on page 2.
    expect(office.sort()).toEqual([
      'DataSourceConfigController.getAll',
      'FormDefinitionController.getPreviewForms',
      'FormGuideTextsController.getImage',
    ]);
  });

  it('every route that names DataSourceAdmin runs the data-source access guard, except five that read', () => {
    const unguarded = routes
      .filter((r) => r.roles.includes(Role.DataSourceAdmin))
      .filter((r) => !r.guards.includes(DataSourceAccessGuard))
      .map((r) => r.route);
    // The basic-field catalogue is the same for every data source, and a released form version and the released
    // guide are what every researcher sees, so none of them needs the key check.
    expect(unguarded.sort()).toEqual([
      'FormDefinitionController.getBasicFields',
      'FormDefinitionController.getReleasedVersion',
      // FDPG-6: a picture of a released version's notes is read as the released version is.
      'FormGuideTextsController.getReleasedImage',
      'GuideController.getCurrent',
      'GuideController.getImage',
    ]);
  });

  it('every route that needs a login names its roles, except one with its own access guard (S6)', () => {
    const anyToken = routes.filter((r) => r.guards.includes(JwtAuthGuard) && r.roles.length === 0).map((r) => r.route);
    // TMF's application route names no roles: its own guard (ProposalAccessGuard) checks the account against the
    // application it reads.
    expect(anyToken).toEqual(['ProposalCrudController.find']);
    expect(routes.find((r) => r.route === 'ProposalCrudController.find')?.guards).toContain(ProposalAccessGuard);
  });

  it('the two read routes of the form definitions take every application role and DataSourceAdmin (S6)', () => {
    const rolesOf = (route: string) =>
      routes
        .find((r) => r.route === route)
        ?.roles.slice()
        .sort();
    const expected = [...APPLICATION_ROLES, Role.DataSourceAdmin].sort();
    expect(rolesOf('FormDefinitionController.getBasicFields')).toEqual(expected);
    expect(rolesOf('FormDefinitionController.getReleasedVersion')).toEqual(expected);
  });

  it('the released guide takes every application role and DataSourceAdmin; its draft stays with Admin (FDPG-17)', () => {
    const rolesOf = (route: string) =>
      routes
        .find((r) => r.route === route)
        ?.roles.slice()
        .sort();
    expect(rolesOf('GuideController.getCurrent')).toEqual([...APPLICATION_ROLES, Role.DataSourceAdmin].sort());
    expect(rolesOf('GuideController.getDraft')).toEqual([Role.Admin]);
  });

  it('the data holders of a data source: its DataSourceAdmin and Admin, behind the access guard (FDPG-57)', () => {
    const holderRoutes = routes.filter((r) => r.route.startsWith('DataSourceHoldersController.'));
    expect(holderRoutes.map((r) => r.route).sort()).toEqual([
      'DataSourceHoldersController.add',
      'DataSourceHoldersController.get',
      'DataSourceHoldersController.getCandidates',
      'DataSourceHoldersController.getPeople',
      'DataSourceHoldersController.remove',
      'DataSourceHoldersController.setPeople',
    ]);
    for (const route of holderRoutes) {
      expect(route.roles.slice().sort()).toEqual([Role.Admin, Role.DataSourceAdmin].sort());
      expect(route.guards).toContain(DataSourceAccessGuard);
    }
  });

  it('Admin alone imports data holders and decides on a withdrawn record (FDPG-26)', () => {
    const rolesOf = (route: string) => routes.find((r) => r.route === route)?.roles;
    expect(rolesOf('DataHolderController.import')).toEqual([Role.Admin]);
    expect(rolesOf('DataSourceConfigController.decideWithdrawn')).toEqual([Role.Admin]);
    expect(routes.find((r) => r.route === 'DataSourceConfigController.decideWithdrawn')?.guards).toContain(
      DataSourceAccessGuard,
    );
  });

  // FDPG-13: the start page "My data source" shows the DataSourceAdmin the readiness of an assigned data source.
  it('the readiness of a data source: Admin and its DataSourceAdmin, behind the access guard (FDPG-26, FDPG-13)', () => {
    const route = routes.find((r) => r.route === 'DataSourceConfigController.getReadiness');
    expect(route?.roles.slice().sort()).toEqual([Role.Admin, Role.DataSourceAdmin].sort());
    expect(route?.guards).toContain(DataSourceAccessGuard);
  });

  // FDPG-6 and FDPG-28: a picture is uploaded by the roles that edit its text and read as its text is read.
  it('the pictures of the guide and the guidance follow the roles of their texts', () => {
    const find = (route: string) => routes.find((r) => r.route === route);
    const rolesOf = (route: string) => find(route)?.roles.slice().sort();
    expect(rolesOf('GuideController.uploadImage')).toEqual([Role.Admin]);
    expect(rolesOf('GuideController.getImage')).toEqual([...APPLICATION_ROLES, Role.DataSourceAdmin].sort());
    for (const route of ['ConfigTemplateController.uploadGuidanceImage', 'ConfigTemplateController.getGuidanceImage']) {
      expect(rolesOf(route)).toEqual([Role.Admin, Role.DataSourceAdmin]);
      expect(find(route)?.guards).toContain(DataSourceAccessGuard);
    }
    expect(rolesOf('OfferedTemplateController.getGuidanceImage')).toEqual([...APPLICATION_ROLES].sort());
  });

  // FDPG-6: a data source's notes and statements are written as its form is; the pictures of a released version's
  // notes are read as the released version is.
  it("a data source's notes and statements follow the roles of its form", () => {
    const find = (route: string) => routes.find((r) => r.route === route);
    const rolesOf = (route: string) => find(route)?.roles.slice().sort();
    for (const route of ['FormGuideTextsController.save', 'FormGuideTextsController.uploadImage']) {
      expect(rolesOf(route)).toEqual([Role.Admin, Role.DataSourceAdmin]);
      expect(find(route)?.guards).toContain(DataSourceAccessGuard);
    }
    expect(rolesOf('FormGuideTextsController.getImage')).toEqual([Role.Admin, Role.DataSourceAdmin, Role.FdpgMember]);
    expect(find('FormGuideTextsController.getImage')?.guards).toContain(DataSourceAccessGuard);
    expect(rolesOf('FormGuideTextsController.getReleasedImage')).toEqual(
      rolesOf('FormDefinitionController.getReleasedVersion'),
    );
  });

  it('only Admin reads a Hub record by its external identifier, pending and withdrawn ones included (S11)', () => {
    expect(routes.find((r) => r.route === 'DataSourceController.getByExternalIdentifier')?.roles).toEqual([Role.Admin]);
  });
});
