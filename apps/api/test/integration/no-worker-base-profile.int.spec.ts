import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { Locale, Permission, UserRole } from '@chantia/shared';
import { InviteUserCommand } from '../../src/identity/application/commands/invite-user.command';
import { InviteUserHandler } from '../../src/identity/application/commands/invite-user.handler';
import { UpdateUserCommand } from '../../src/identity/application/commands/update-user.command';
import { UpdateUserHandler } from '../../src/identity/application/commands/update-user.handler';
import { RoleWithoutProfileException } from '../../src/identity/domain/exceptions/identity.exceptions';
import { harness } from './harness';

/** PO, 2026-12-11: a worker has no account — no Ouvrier base profile, and `worker` grants nothing of its own. */
describe('no base profile for worker', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  const invite = new InviteUserHandler(
    h.users,
    { findById: async (id: string) => ({ id, name: 'C' }) } as never,
    { issueFor: async () => ({ invitationPath: '/invitation/t', expiresAt: new Date('2027-01-01') }) } as never,
    { publish: () => undefined } as never,
    h.access,
    { isCompanyWorker: async () => false } as never,
  );
  const typed = () => ({ email: `${randomUUID()}@int.test`, firstName: 'Nour', lastName: 'Saidi', locale: Locale.FRENCH });

  it('gives a new company three base profiles, and an account invited on a profile of its own that profile only', async () => {
    const c = await h.company([{ role: UserRole.ADMIN }]);
    const bases = await h.base.accessProfile.findMany({ where: { organizationId: c.organizationId, baseKey: { not: null } }, select: { baseKey: true } });
    expect(bases.map((profile) => profile.baseKey).sort()).toEqual([UserRole.ADMIN, UserRole.FOREMAN, UserRole.SITE_MANAGER].sort());
    const own = await h.base.accessProfile.create({
      data: { organizationId: c.organizationId, name: 'Pointeur', description: '', permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ] },
    });

    const { user } = await h.as(c.organizationId, () =>
      invite.execute(new InviteUserCommand(c.organizationId, { ...typed(), role: UserRole.WORKER, accesses: [{ profileId: own.id, allWorksites: true, worksiteIds: [] }] }, c.accounts[0]!.id)),
    );

    const held = await h.base.userAccess.findMany({ where: { userId: user.id }, select: { profileId: true, allWorksites: true } });
    expect(held).toEqual([{ profileId: own.id, allWorksites: true }]);
    // Nothing made for the role on the way.
    expect(await h.base.accessProfile.count({ where: { organizationId: c.organizationId, baseKey: UserRole.WORKER } })).toBe(0);
  });

  it('refuses worker without a profile — sent or by default — and writes no account', async () => {
    const c = await h.company([{ role: UserRole.ADMIN }]);
    const before = await h.base.user.count({ where: { organizationId: c.organizationId } });
    for (const role of [UserRole.WORKER, undefined]) {
      const sent = { ...typed(), role };
      await expect(h.as(c.organizationId, () => invite.execute(new InviteUserCommand(c.organizationId, sent, c.accounts[0]!.id)))).rejects.toBeInstanceOf(
        RoleWithoutProfileException,
      );
      expect(await h.base.user.count({ where: { organizationId: c.organizationId } })).toBe(before);
    }
    // A foreman without accesses still gets the foreman's base profile.
    const { user } = await h.as(c.organizationId, () => invite.execute(new InviteUserCommand(c.organizationId, { ...typed(), role: UserRole.FOREMAN }, c.accounts[0]!.id)));
    const [access] = await h.base.userAccess.findMany({ where: { userId: user.id }, include: { profile: { select: { baseKey: true } } } });
    expect(access?.profile.baseKey).toBe(UserRole.FOREMAN);
  });

  it('keeps the accesses chosen for an existing worker account through every change it may take — its role never re-derived', async () => {
    const c = await h.company([{ role: UserRole.ADMIN }]);
    const own = await h.base.accessProfile.create({
      data: { organizationId: c.organizationId, name: 'Pointeur', description: '', permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ] },
    });
    const { user } = await h.as(c.organizationId, () =>
      invite.execute(new InviteUserCommand(c.organizationId, { ...typed(), role: UserRole.WORKER, accesses: [{ profileId: own.id, allWorksites: true, worksiteIds: [] }] }, c.accounts[0]!.id)),
    );
    const update = new UpdateUserHandler(h.users, { revokeAllForUser: async () => undefined } as never, h.access, { isCompanyWorker: async () => false } as never);
    const held = () => h.base.userAccess.findMany({ where: { userId: user.id }, select: { profileId: true, allWorksites: true } });
    const before = await held();
    expect(before).toEqual([{ profileId: own.id, allWorksites: true }]);

    // A name, the same role sent again, off and on again: the accesses stay.
    for (const change of [{ firstName: 'Nourhene' }, { role: UserRole.WORKER }, { active: false }, { active: true }]) {
      await h.as(c.organizationId, () => update.execute(new UpdateUserCommand(user.id, change, c.accounts[0]!.id)));
      expect(await held()).toEqual(before);
    }
  });

  it('refuses worker on the account as it stands under the lock — moved off worker by another administrator in between, its accesses kept', async () => {
    const c = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
    const own = await h.base.accessProfile.create({
      data: { organizationId: c.organizationId, name: 'Pointeur', description: '', permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ] },
    });
    const { user } = await h.as(c.organizationId, () =>
      invite.execute(new InviteUserCommand(c.organizationId, { ...typed(), role: UserRole.WORKER, accesses: [{ profileId: own.id, allWorksites: true, worksiteIds: [] }] }, c.accounts[0]!.id)),
    );
    const held = () => h.base.userAccess.findMany({ where: { userId: user.id }, select: { profileId: true, allWorksites: true } });
    const before = await held();
    // Read as worker; then, before the lock, the other administrator makes it a foreman.
    const users = Object.create(h.users, {
      findById: {
        value: async (id: string) => {
          const read = await h.users.findById(id);
          await h.base.user.update({ where: { id }, data: { role: UserRole.FOREMAN } });
          return read;
        },
      },
    }) as typeof h.users;
    const update = new UpdateUserHandler(users, { revokeAllForUser: async () => undefined } as never, h.access, { isCompanyWorker: async () => false } as never);
    await expect(h.as(c.organizationId, () => update.execute(new UpdateUserCommand(user.id, { role: UserRole.WORKER }, c.accounts[0]!.id)))).rejects.toBeInstanceOf(RoleWithoutProfileException);
    expect(await h.base.user.findUniqueOrThrow({ where: { id: user.id }, select: { role: true } })).toEqual({ role: UserRole.FOREMAN });
    expect(await held()).toEqual(before);
  });
});
