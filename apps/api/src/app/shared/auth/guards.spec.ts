import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { IAccessGrant, Permission, ROLE_PERMISSIONS, UserRole } from '@chantia/shared';
import { AUTH_USER_KEY } from './authenticated-user';
import { PermissionsGuard } from './permissions.guard';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY, WORKSITE_PARAM_KEY } from './require-permissions.decorator';
import { ROLES_KEY } from './roles.decorator';
import { RolesGuard } from './roles.guard';

/**
 * The two guards every route leans on, against the base profiles' permissions.
 *
 * The case worth the most is the fleet's: writing a machine asks for
 * `equipment:manage` **and** `budget:manage`, and a role holding one of the two
 * must be refused — several permissions mean all of them.
 */

function contextFor(
  metadata: Record<string, unknown>,
  user?: { id: string; role: UserRole },
  params: Record<string, string> = {},
): ExecutionContext {
  const handler = () => undefined;
  for (const [key, value] of Object.entries(metadata)) {
    Reflect.defineMetadata(key, value, handler);
  }
  const request = user ? { [AUTH_USER_KEY]: { ...user }, params } : { params };
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** Each account holds its role's base profile: the lead on every worksite, the foreman on A. */
/** Worksites A and B are the caller's company's; C is another's — the locator, tenant-scoped, never finds it. */
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_COMPANY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TASK_A = 'a0000000-0000-4000-8000-00000000000a';
const TASK_B = 'b0000000-0000-4000-8000-00000000000b';
const GRANTS: Record<string, IAccessGrant> = {
  lead: { accesses: [{ permissions: ROLE_PERMISSIONS[UserRole.SITE_MANAGER], allWorksites: true, worksiteIds: [] }] },
  foreman: { accesses: [{ permissions: ROLE_PERMISSIONS[UserRole.FOREMAN], allWorksites: false, worksiteIds: [A] }] },
};
const grants = {
  grantFor: vi.fn(async (id: string) => GRANTS[id] ?? { accesses: [] }),
  standingOf: vi.fn(async (id: string) => ({ active: true, grant: GRANTS[id] ?? { accesses: [] }, external: false, externalRole: null })),
  changed: vi.fn(),
  setWorksiteMembers: vi.fn(),
};
const locator = {
  worksiteOf: vi.fn(async (resource: string, id: string) =>
    resource === 'worksite'
      ? ([A, B].includes(id) ? id : null)
      : ({ [TASK_A]: A, [TASK_B]: B } as Record<string, string>)[id] ?? null,
  ),
};
const permissions = new PermissionsGuard(new Reflector(), grants, locator);
const roles = new RolesGuard(new Reflector());
const lead = { id: 'lead', role: UserRole.SITE_MANAGER };
const foreman = { id: 'foreman', role: UserRole.FOREMAN };

describe('PermissionsGuard', () => {
  it('lets through a route that asks for nothing — and still loads the grant', async () => {
    const context = contextFor({}, foreman);
    await expect(permissions.canActivate(context)).resolves.toBe(true);
    const request = context.switchToHttp().getRequest() as Record<string, { grant: IAccessGrant }>;
    expect(request[AUTH_USER_KEY]?.grant).toBe(GRANTS.foreman);
    await expect(permissions.canActivate(contextFor({}))).resolves.toBe(true);
  });

  it('lets through a caller holding every permission asked', async () => {
    const context = contextFor(
      { [PERMISSIONS_KEY]: [Permission.EQUIPMENT_MANAGE, Permission.BUDGET_MANAGE] },
      lead,
    );
    await expect(permissions.canActivate(context)).resolves.toBe(true);
  });

  it('refuses a caller missing one of them — all, not any', async () => {
    const context = contextFor(
      { [PERMISSIONS_KEY]: [Permission.EQUIPMENT_READ, Permission.BUDGET_READ] },
      foreman,
    );
    await expect(permissions.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('checks a route about a worksite on that worksite', async () => {
    const asks = { [PERMISSIONS_KEY]: [Permission.TIMESHEET_MANAGE] };
    await expect(permissions.canActivate(contextFor(asks, foreman, { worksiteId: A }))).resolves.toBe(true);
    // Outside the foreman's scope, the worksite does not exist for them.
    await expect(permissions.canActivate(contextFor(asks, foreman, { worksiteId: B }))).rejects.toThrow(
      NotFoundException,
    );
    await expect(permissions.canActivate(contextFor(asks, lead, { worksiteId: B }))).resolves.toBe(true);
  });

  it('answers 403 on a worksite the caller sees but may not act on', async () => {
    const context = contextFor({ [PERMISSIONS_KEY]: [Permission.BUDGET_READ] }, foreman, { worksiteId: A });
    await expect(permissions.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('reads the worksite from the parameter a route names', async () => {
    const context = contextFor(
      { [PERMISSIONS_KEY]: [Permission.WORKSITE_READ], [WORKSITE_PARAM_KEY]: 'id' },
      foreman,
      { id: B },
    );
    await expect(permissions.canActivate(context)).rejects.toThrow(NotFoundException);
  });

  it('finds the worksite of a task named by its own id, and checks the permissions there', async () => {
    const asks = {
      [PERMISSIONS_KEY]: [Permission.PROGRESS_RECORD],
      [WORKSITE_OF_KEY]: { resource: 'worksiteTask', param: 'id' },
    };
    await expect(permissions.canActivate(contextFor(asks, foreman, { id: TASK_A }))).resolves.toBe(true);
    // A task of a worksite outside the foreman's scope, and a task that does not exist.
    await expect(permissions.canActivate(contextFor(asks, foreman, { id: TASK_B }))).rejects.toThrow(
      NotFoundException,
    );
    await expect(permissions.canActivate(contextFor(asks, lead, { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }))).rejects.toThrow(
      NotFoundException,
    );
    expect(locator.worksiteOf).toHaveBeenCalledWith('worksiteTask', TASK_A);
  });

  it('answers a resource out of reach exactly as one that does not exist — its own name and id, never its worksite’s (#175)', async () => {
    const asks = {
      [PERMISSIONS_KEY]: [Permission.PROGRESS_RECORD],
      [WORKSITE_OF_KEY]: { resource: 'worksiteTask', param: 'id' },
    };
    const MISSING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const answer = async (id: string) =>
      (await permissions.canActivate(contextFor(asks, foreman, { id })).catch((error: unknown) => error)) as NotFoundException;

    const outOfReach = await answer(TASK_B);
    const unknown = await answer(MISSING);

    expect(outOfReach).toBeInstanceOf(NotFoundException);
    expect(outOfReach.message).toBe(`WorksiteTask with id ${TASK_B} not found`);
    expect(outOfReach.message).not.toContain(B);
    expect(unknown.message).toBe(`WorksiteTask with id ${MISSING} not found`);
    // The same shape, word for word, but for the id each asked about.
    expect(outOfReach.message.replace(TASK_B, '<id>')).toBe(unknown.message.replace(MISSING, '<id>'));
  });

  it('answers 404 for a worksite of another company — even to an access on every worksite', async () => {
    const asks = { [PERMISSIONS_KEY]: [Permission.TIMESHEET_MANAGE] };
    await expect(permissions.canActivate(contextFor(asks, lead, { worksiteId: OTHER_COMPANY }))).rejects.toThrow(
      NotFoundException,
    );
    expect(locator.worksiteOf).toHaveBeenCalledWith('worksite', OTHER_COMPANY);
  });

  it('answers 400 for an id that is not one, without asking the database', async () => {
    locator.worksiteOf.mockClear();
    const asks = { [PERMISSIONS_KEY]: [Permission.WORKSITE_READ] };
    await expect(permissions.canActivate(contextFor(asks, lead, { worksiteId: 'nope' }))).rejects.toThrow(
      BadRequestException,
    );
    expect(locator.worksiteOf).not.toHaveBeenCalled();
  });

  it('refuses nobody with a 401, not a 403', async () => {
    const context = contextFor({ [PERMISSIONS_KEY]: [Permission.WORKSITE_READ] });
    await expect(permissions.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
});

describe('RolesGuard', () => {
  it('lets through a route that names no role, and a role it names', () => {
    expect(roles.canActivate(contextFor({}))).toBe(true);
    expect(
      roles.canActivate(contextFor({ [ROLES_KEY]: [UserRole.ADMIN] }, { id: 'a', role: UserRole.ADMIN })),
    ).toBe(true);
  });

  it('refuses another role, and nobody', () => {
    expect(() =>
      roles.canActivate(contextFor({ [ROLES_KEY]: [UserRole.ADMIN] }, { id: 'w', role: UserRole.WORKER })),
    ).toThrow(ForbiddenException);
    expect(() => roles.canActivate(contextFor({ [ROLES_KEY]: [UserRole.ADMIN] }))).toThrow(
      UnauthorizedException,
    );
  });
});
