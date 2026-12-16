import { GUARDS_METADATA } from '@nestjs/common/constants';
import * as fs from 'fs';
import * as path from 'path';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { DataSourceAccessGuard } from '../guards/data-source-access.guard';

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

  it('only the data-source configuration routes name DataSourceAdmin', () => {
    const configurationControllers = [
      'DataSourceConfigController.',
      'FormDefinitionController.',
      'DataDictionaryController.',
      'ConfigReleaseController.',
      'ConfigTemplateController.',
      'VariablesSettingsController.',
    ];
    const withRole = routes.filter((r) => r.roles.includes(Role.DataSourceAdmin)).map((r) => r.route);
    expect(withRole.length).toBeGreaterThan(0);
    expect(withRole.filter((route) => !configurationControllers.some((prefix) => route.startsWith(prefix)))).toEqual(
      [],
    );
  });

  it('the FDPG office reaches two guarded routes, both for reading: the list and the preview (FDPG-17)', () => {
    const office = routes
      .filter((r) => r.guards.includes(DataSourceAccessGuard) && r.roles.includes(Role.FdpgMember))
      .map((r) => r.route);
    expect(office.sort()).toEqual(['DataSourceConfigController.getAll', 'FormDefinitionController.getPreviewForms']);
  });

  it('every route that names DataSourceAdmin runs the data-source access guard', () => {
    const unguarded = routes
      .filter((r) => r.roles.includes(Role.DataSourceAdmin))
      .filter((r) => !r.guards.includes(DataSourceAccessGuard))
      .map((r) => r.route);
    expect(unguarded).toEqual([]);
  });
});
