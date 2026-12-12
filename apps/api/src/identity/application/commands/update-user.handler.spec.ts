import { describe, expect, it, vi } from 'vitest';
import { ExternalRole, UserRole } from '@chantia/shared';
import { User } from '../../domain/entities/user.entity';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import {
  ExternalAccountFieldException,
  RoleWithoutProfileException,
  SelfTargetedActionException,
  UnknownWorkerException,
} from '../../domain/exceptions/identity.exceptions';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { UpdateUserCommand } from './update-user.command';
import { UpdateUserHandler } from './update-user.handler';

const ORG = 'org-1';

function aUser(overrides: Partial<{ id: string; role: UserRole; active: boolean }> = {}): User {
  return User.create({
    id: overrides.id ?? 'user-1',
    organizationId: ORG,
    email: 'someone@example.test',
    passwordHash: 'scrypt$…',
    firstName: 'Ada',
    lastName: 'Lovelace',
    role: overrides.role ?? UserRole.ADMIN,
    active: overrides.active ?? true,
  });
}

function build(user: User, options: { actorIsAdmin?: boolean; underLock?: User } = {}) {
  const users = {
    findById: vi.fn().mockResolvedValue(user),
    save: vi.fn().mockImplementation((u: User) => Promise.resolve(u)),
    // The repository's own spec checks what is written; here, the check under the lock runs, then the change.
    // As the real one: the check under the lock runs only for a role or an
    // activation, on the account as it is then (`options.underLock`, or as read).
    change: vi.fn(
      async (
        _id: string,
        changes: Parameters<User['withProfile']>[0],
        underLock?: (u: User, tx: unknown) => Promise<void>,
      ) => {
        if (changes.role !== undefined || changes.active !== undefined) {
          await underLock?.(options.underLock ?? user, {});
        }
        return user.withProfile(changes);
      },
    ),
  } as unknown as UserRepositoryPort;

  const refreshTokens = {
    revokeAllForUser: vi.fn().mockResolvedValue(undefined),
  } as unknown as RefreshTokenRepositoryPort;

  const access = {
    fromRole: vi.fn(),
    forget: vi.fn(),
    check: vi.fn(),
    assign: vi.fn(),
    changed: vi.fn(),
    keepingAnAdministrator: vi.fn(),
    // Here, the role says who is an administrator; the access module's own spec checks the profile.
    assertMayManage: vi.fn(async (_actor: string, target: string | null, grants: { role?: UserRole } = {}, _tx?: unknown) => {
      const targetIsAdmin = target === user.id && user.role === UserRole.ADMIN;
      if ((grants.role === UserRole.ADMIN || targetIsAdmin) && options.actorIsAdmin === false) {
        throw new Error('administrators only');
      }
    }),
  };

  const workers = { isCompanyWorker: vi.fn(async (id: string) => id === 'w-1') };

  return {
    handler: new UpdateUserHandler(users, refreshTokens, access, workers),
    users,
    refreshTokens,
    access,
  };
}

describe('UpdateUserHandler — acting on your own account', () => {
  /**
   * The regression this file exists for. The guard used to read "you cannot
   * demote yourself", which was only safe while `USER_MANAGE` belonged to admins
   * alone: granting that permission to another role would have turned this route
   * into self-promotion, with nothing in this file changing.
   */
  it('refuses a self-promotion, whatever role the caller currently holds', async () => {
    const siteManager = aUser({ id: 'me', role: UserRole.SITE_MANAGER });
    const { handler } = build(siteManager);

    await expect(
      handler.execute(new UpdateUserCommand('me', { role: UserRole.ADMIN }, 'me')),
    ).rejects.toBeInstanceOf(SelfTargetedActionException);
  });

  it('refuses a self-demotion', async () => {
    const { handler } = build(aUser({ id: 'me', role: UserRole.ADMIN }));

    await expect(
      handler.execute(new UpdateUserCommand('me', { role: UserRole.WORKER }, 'me')),
    ).rejects.toBeInstanceOf(SelfTargetedActionException);
  });

  it('refuses a self-deactivation', async () => {
    const { handler } = build(aUser({ id: 'me' }));

    await expect(
      handler.execute(new UpdateUserCommand('me', { active: false }, 'me')),
    ).rejects.toBeInstanceOf(SelfTargetedActionException);
  });

  it('accepts re-sending the role you already hold — a full-object PATCH is not a change', async () => {
    const { handler } = build(aUser({ id: 'me', role: UserRole.ADMIN }));

    const updated = await handler.execute(
      new UpdateUserCommand('me', { role: UserRole.ADMIN, firstName: 'Augusta' }, 'me'),
    );
    expect(updated.firstName).toBe('Augusta');
  });

  it('accepts editing your own profile', async () => {
    const { handler } = build(aUser({ id: 'me' }));

    const updated = await handler.execute(
      new UpdateUserCommand('me', { firstName: 'Augusta' }, 'me'),
    );
    expect(updated.firstName).toBe('Augusta');
  });
});

describe('UpdateUserHandler — acting on somebody else', () => {
  it('lets an admin promote another account', async () => {
    const { handler } = build(aUser({ id: 'other', role: UserRole.FOREMAN }));

    const updated = await handler.execute(
      new UpdateUserCommand('other', { role: UserRole.ADMIN }, 'me'),
    );
    expect(updated.role).toBe(UserRole.ADMIN);
  });

  it('moves nobody to worker — it has no base profile (PO, 2026-12-11) — but takes it resent unchanged', async () => {
    const { handler, users } = build(aUser({ id: 'other', role: UserRole.FOREMAN }));
    const refused = await handler.execute(new UpdateUserCommand('other', { role: UserRole.WORKER }, 'me')).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RoleWithoutProfileException);
    expect((refused as RoleWithoutProfileException).fieldErrors).toEqual([expect.objectContaining({ field: 'role', code: 'access.errors.roleWithoutProfile' })]);
    expect(users.change).not.toHaveBeenCalled();

    const already = build(aUser({ id: 'other', role: UserRole.WORKER }));
    await expect(already.handler.execute(new UpdateUserCommand('other', { role: UserRole.WORKER, firstName: 'Ada' }, 'me'))).resolves.toMatchObject({ role: UserRole.WORKER });
  });

  it('lets nobody but an administrator promote, demote or deactivate an administrator', async () => {
    const promote = build(aUser({ id: 'other', role: UserRole.FOREMAN }), { actorIsAdmin: false });
    await expect(
      promote.handler.execute(new UpdateUserCommand('other', { role: UserRole.ADMIN }, 'me')),
    ).rejects.toThrow('administrators only');
    expect(promote.users.change).not.toHaveBeenCalled();

    const demote = build(aUser({ id: 'other', role: UserRole.ADMIN }), { actorIsAdmin: false });
    await expect(
      demote.handler.execute(new UpdateUserCommand('other', { active: false }, 'me')),
    ).rejects.toThrow('administrators only');
    expect(demote.users.change).not.toHaveBeenCalled();
  });

  it('lets a profile with user:manage manage the other accounts', async () => {
    const { handler } = build(aUser({ id: 'other', role: UserRole.WORKER }), { actorIsAdmin: false });

    await expect(handler.execute(new UpdateUserCommand('other', { active: false }, 'me'))).resolves.toBeTruthy();
  });

  it('leaves the last administrator to the save — refused there, under a lock, nothing revoked', async () => {
    const { handler, users, refreshTokens, access } = build(aUser({ id: 'other', role: UserRole.ADMIN }));
    vi.mocked(users.change).mockRejectedValueOnce(new Error('last administrator'));

    await expect(handler.execute(new UpdateUserCommand('other', { active: false }, 'me'))).rejects.toThrow(
      'last administrator',
    );
    expect(refreshTokens.revokeAllForUser).not.toHaveBeenCalled();
    expect(access.changed).not.toHaveBeenCalled();
  });

  it('revokes the sessions of an account it deactivates', async () => {
    const { handler, refreshTokens } = build(aUser({ id: 'other', role: UserRole.WORKER }));

    await handler.execute(new UpdateUserCommand('other', { active: false }, 'me'));
    expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('other');
  });

  it('cuts a deactivated account off at its next request: what was cached about it is forgotten', async () => {
    const { handler, access } = build(aUser({ id: 'other', role: UserRole.WORKER }));

    await handler.execute(new UpdateUserCommand('other', { active: false }, 'me'));
    expect(access.changed).toHaveBeenCalledTimes(1);
  });

  it('lets a reactivated account back in at once, without revoking anything', async () => {
    const { handler, access, refreshTokens } = build(aUser({ id: 'other', role: UserRole.WORKER, active: false }));

    const updated = await handler.execute(new UpdateUserCommand('other', { active: true }, 'me'));
    expect(updated.active).toBe(true);
    expect(access.changed).toHaveBeenCalledTimes(1);
    expect(refreshTokens.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('leaves the cache alone when the activation does not change', async () => {
    const { handler, access } = build(aUser({ id: 'other', role: UserRole.WORKER }));

    await handler.execute(new UpdateUserCommand('other', { active: true, firstName: 'Ada' }, 'me'));
    expect(access.changed).not.toHaveBeenCalled();
  });

  it('gives an outside party no staff role and no worker record', async () => {
    const outside = User.create({
      id: 'moe',
      organizationId: 'org-1',
      email: 'moe@bureau.tn',
      firstName: 'Sana',
      lastName: 'Mejri',
      externalRole: ExternalRole.ENGINEER,
    });
    const { handler, users } = build(outside);

    await expect(
      handler.execute(new UpdateUserCommand('moe', { role: UserRole.SITE_MANAGER }, 'me')),
    ).rejects.toBeInstanceOf(ExternalAccountFieldException);
    await expect(handler.execute(new UpdateUserCommand('moe', { workerId: 'w-1' }, 'me'))).rejects.toBeInstanceOf(
      ExternalAccountFieldException,
    );
    expect(users.change).not.toHaveBeenCalled();

    // Deactivating one is as for anybody.
    await expect(handler.execute(new UpdateUserCommand('moe', { active: false }, 'me'))).resolves.toMatchObject({
      active: false,
      externalRole: ExternalRole.ENGINEER,
    });
  });

  it('writes only what was asked: a name, checked once, without the lock', async () => {
    const { handler, users, access } = build(aUser({ id: 'other', role: UserRole.ADMIN }));

    await handler.execute(new UpdateUserCommand('other', { firstName: 'Augusta' }, 'me'));

    expect(vi.mocked(users.change).mock.calls[0]?.[1]).toEqual({ firstName: 'Augusta' });
    expect(access.assertMayManage).toHaveBeenCalledTimes(1);
  });

  it('checks the administrator rule again under the lock for a role or an activation', async () => {
    const { handler, access } = build(aUser({ id: 'other', role: UserRole.WORKER }));

    await handler.execute(new UpdateUserCommand('other', { active: false }, 'me'));

    expect(access.assertMayManage).toHaveBeenCalledTimes(2);
    expect(vi.mocked(access.assertMayManage).mock.calls[1]?.[3]).toEqual({});
  });

  it('never lets anyone undo a change made to their own account meanwhile', async () => {
    // Read as a site manager, active. Under the lock: demoted to foreman, then deactivated.
    const me = aUser({ id: 'me', role: UserRole.SITE_MANAGER });
    const demoted = build(me, { underLock: aUser({ id: 'me', role: UserRole.FOREMAN }) });
    await expect(
      demoted.handler.execute(new UpdateUserCommand('me', { role: UserRole.SITE_MANAGER }, 'me')),
    ).rejects.toBeInstanceOf(SelfTargetedActionException);

    const deactivated = build(me, { underLock: aUser({ id: 'me', role: UserRole.SITE_MANAGER, active: false }) });
    await expect(
      deactivated.handler.execute(new UpdateUserCommand('me', { active: true }, 'me')),
    ).rejects.toBeInstanceOf(SelfTargetedActionException);
  });

  it('refuses worker on the account as it stands under the lock, not as it was read — resending worker to one made a foreman meanwhile', async () => {
    const moved = build(aUser({ id: 'other', role: UserRole.WORKER }), { underLock: aUser({ id: 'other', role: UserRole.FOREMAN }) });
    await expect(moved.handler.execute(new UpdateUserCommand('other', { role: UserRole.WORKER }, 'admin'))).rejects.toBeInstanceOf(RoleWithoutProfileException);
    // Still worker under the lock: resending it is no change, and passes.
    const kept = build(aUser({ id: 'other', role: UserRole.WORKER }));
    await expect(kept.handler.execute(new UpdateUserCommand('other', { role: UserRole.WORKER }, 'admin'))).resolves.toBeDefined();
  });

  it('links an account to a worker of the company only', async () => {
    const { handler, users } = build(aUser({ id: 'other', role: UserRole.WORKER }));

    await expect(handler.execute(new UpdateUserCommand('other', { workerId: 'elsewhere' }, 'me'))).rejects.toBeInstanceOf(
      UnknownWorkerException,
    );
    expect(users.change).not.toHaveBeenCalled();

    await handler.execute(new UpdateUserCommand('other', { workerId: 'w-1' }, 'me'));
    // Unlinking needs no check.
    await handler.execute(new UpdateUserCommand('other', { workerId: null }, 'me'));
    expect(users.change).toHaveBeenCalledTimes(2);
  });
});

describe('UpdateUserHandler — a change made on an account changed since (409)', () => {
  const READ_AT = new Date('2026-12-05T10:00:00.000Z');
  const readAt = () =>
    User.create({ ...aUser({ role: UserRole.FOREMAN }), updatedAt: READ_AT });

  it('refuses a change made on an older copy, before anything is written — once the rights are checked', async () => {
    const { handler, users, access } = build(readAt());

    await expect(
      handler.execute(new UpdateUserCommand('user-1', { active: false, expectedUpdatedAt: '2026-12-05T09:59:59.999Z' }, 'admin')),
    ).rejects.toBeInstanceOf(StaleEditException);
    expect(users.change).not.toHaveBeenCalled();
    expect(access.assertMayManage).toHaveBeenCalled();
  });

  it('answers a caller without the right 403, never 409 — the version is not theirs to probe', async () => {
    // An administrator's account, an older copy, a caller who is not an administrator.
    const admin = User.create({ ...aUser({ role: UserRole.ADMIN }), updatedAt: READ_AT });
    const { handler, users } = build(admin, { actorIsAdmin: false });

    await expect(
      handler.execute(new UpdateUserCommand('user-1', { active: false, expectedUpdatedAt: '2026-12-05T09:59:59.999Z' }, 'secretary')),
    ).rejects.toThrow('administrators only');
    expect(users.change).not.toHaveBeenCalled();
  });

  it('answers a change to one’s own role 403 too — before the version', async () => {
    const { handler } = build(readAt());

    await expect(
      handler.execute(new UpdateUserCommand('user-1', { role: UserRole.ADMIN, expectedUpdatedAt: '2026-12-05T09:59:59.999Z' }, 'user-1')),
    ).rejects.toBeInstanceOf(SelfTargetedActionException);
  });

  it('passes the version on to the write, which refuses a change landing in between', async () => {
    const { handler, users } = build(readAt());

    await handler.execute(new UpdateUserCommand('user-1', { lastName: 'Byron', expectedUpdatedAt: READ_AT.toISOString() }, 'admin'));

    expect((users.change as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toEqual({ lastName: 'Byron', expectedUpdatedAt: READ_AT });
  });

  it('writes as before without a version: a toggle carries no copy', async () => {
    const { handler, users } = build(readAt());

    await handler.execute(new UpdateUserCommand('user-1', { active: false }, 'admin'));

    expect((users.change as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toEqual({ active: false, expectedUpdatedAt: undefined });
  });
});
