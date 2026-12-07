import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { DataSourceAccessGuard } from '../guards/data-source-access.guard';

describe('DataSourceAccessGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() };
  let guard: DataSourceAccessGuard;

  const contextFor = (user: Partial<IRequestUser> | undefined, params: Record<string, unknown> = {}) =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({ getRequest: () => ({ user, params }) }),
    }) as unknown as ExecutionContext;

  const dataSourceAdmin = (keys: string[], selected: Role = Role.DataSourceAdmin): Partial<IRequestUser> => ({
    roles: [Role.DataSourceAdmin],
    singleKnownRole: selected,
    dataSourceKeys: keys,
  });

  beforeEach(() => {
    reflector.getAllAndOverride.mockReset().mockReturnValue([Role.DataSourceAdmin]);
    guard = new DataSourceAccessGuard(reflector as unknown as Reflector);
  });

  it('lets a DataSourceAdmin open a data source whose key is assigned', () => {
    expect(guard.canActivate(contextFor(dataSourceAdmin(['GEMTEX']), { key: 'GEMTEX' }))).toBe(true);
  });

  it('compares keys without regard to case or surrounding spaces', () => {
    expect(guard.canActivate(contextFor(dataSourceAdmin(['GEMTEX']), { key: ' gemtex ' }))).toBe(true);
  });

  it('refuses a data source whose key is not assigned', () => {
    expect(() => guard.canActivate(contextFor(dataSourceAdmin(['GEMTEX']), { key: 'DIFE' }))).toThrow(
      ForbiddenException,
    );
  });

  test.each(['MII', 'mii'])('refuses MII (%s) even when the key is assigned', (key) => {
    expect(() => guard.canActivate(contextFor(dataSourceAdmin(['MII', 'GEMTEX']), { key }))).toThrow(
      'MII is not configured in FDPG',
    );
  });

  it('refuses MII for every role the route names', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.DataSourceAdmin, Role.FdpgMember]);
    const fdpgMember = { roles: [Role.FdpgMember], singleKnownRole: Role.FdpgMember, dataSourceKeys: ['MII'] };
    expect(() => guard.canActivate(contextFor(fdpgMember, { key: 'MII' }))).toThrow(ForbiddenException);
  });

  it('refuses an empty key', () => {
    expect(() => guard.canActivate(contextFor(dataSourceAdmin(['GEMTEX']), { key: '  ' }))).toThrow(ForbiddenException);
  });

  it('refuses when the selected role is not one the route names, even if the account holds it', () => {
    const user = { ...dataSourceAdmin(['GEMTEX'], Role.Researcher), roles: [Role.DataSourceAdmin, Role.Researcher] };
    expect(() => guard.canActivate(contextFor(user, { key: 'GEMTEX' }))).toThrow(ForbiddenException);
  });

  it('refuses when the account has no data source keys', () => {
    const user = { roles: [Role.DataSourceAdmin], singleKnownRole: Role.DataSourceAdmin };
    expect(() => guard.canActivate(contextFor(user, { key: 'GEMTEX' }))).toThrow(ForbiddenException);
  });

  it('refuses a request without a user', () => {
    expect(() => guard.canActivate(contextFor(undefined, { key: 'GEMTEX' }))).toThrow(ForbiddenException);
  });

  it('checks only the selected role on a route without a key', () => {
    expect(guard.canActivate(contextFor(dataSourceAdmin([])))).toBe(true);
    expect(() => guard.canActivate(contextFor(dataSourceAdmin([], Role.FdpgMember)))).toThrow(ForbiddenException);
  });
});
