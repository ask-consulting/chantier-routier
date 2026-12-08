import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { ExternalRole, Permission, UserRole } from '@chantia/shared';
import { AdministratorsOnlyException } from '../../src/app/access/domain/access.exceptions';
import { UpdateUserCommand } from '../../src/identity/application/commands/update-user.command';
import { UpdateUserHandler } from '../../src/identity/application/commands/update-user.handler';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { RefreshTokenRepository } from '../../src/identity/infrastructure/repositories/refresh-token.repository';
import { harness } from './harness';

/**
 * 4b: the engineer signs for the client. Whoever an administrator named to
 * that, or took it from, only an administrator changes — reactivating a
 * deactivated engineer included: an account manager would otherwise bring
 * back the signature an administrator took away.
 */
describe('accounts only an administrator changes (4b)', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  const update = new UpdateUserHandler(
    h.users,
    new RefreshTokenRepository(new IdentityPrismaService(h.prisma, h.tenant)),
    h.access,
    { isCompanyWorker: async () => false } as never,
  );

  /** An administrator, a site manager who manages no administrator, and a deactivated account of the given kind. */
  async function scene(target: 'engineer' | 'laboratory' | 'signatory') {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.SITE_MANAGER }]);
    const [admin, manager] = accounts as [User, User];
    const external = target !== 'signatory';
    const account = await h.as(organizationId, () =>
      h.users.save(
        User.create({
          id: randomUUID(),
          organizationId,
          email: `${randomUUID().slice(0, 8)}@ext.int.test`,
          passwordHash: 'scrypt$test',
          firstName: 'Cible',
          lastName: target,
          role: UserRole.WORKER,
          active: false,
          joinedAt: new Date(),
          ...(external ? { externalRole: target === 'engineer' ? ExternalRole.ENGINEER : ExternalRole.LABORATORY } : {}),
        }),
      ),
    );
    if (target === 'signatory') {
      // Staff holding a profile with the client's signature, given by an administrator.
      const profile = await h.base.accessProfile.create({
        data: { organizationId, name: `Visa ${randomUUID().slice(0, 6)}`, permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_SIGN] },
      });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
    }
    return { organizationId, admin, manager, account };
  }

  it.each(['engineer', 'signatory'] as const)('lets no account manager reactivate the %s — an administrator may', async (target) => {
    const { organizationId, admin, manager, account } = await scene(target);

    await expect(
      h.as(organizationId, () => update.execute(new UpdateUserCommand(account.id, { active: true }, manager.id))),
    ).rejects.toBeInstanceOf(AdministratorsOnlyException);
    expect((await h.base.user.findUniqueOrThrow({ where: { id: account.id } })).active).toBe(false);

    await h.as(organizationId, () => update.execute(new UpdateUserCommand(account.id, { active: true }, admin.id)));
    expect((await h.base.user.findUniqueOrThrow({ where: { id: account.id } })).active).toBe(true);
  });

  it('leaves an outside party whose role opens nothing more to the account managers', async () => {
    const { organizationId, manager, account } = await scene('laboratory');

    await h.as(organizationId, () => update.execute(new UpdateUserCommand(account.id, { active: true }, manager.id)));
    expect((await h.base.user.findUniqueOrThrow({ where: { id: account.id } })).active).toBe(true);
  });

  it('is frozen in the database too: kind and outside role never change, whatever writes', async () => {
    const { organizationId, admin, account } = await scene('laboratory');

    // Straight to the table, past every route: refused.
    await expect(
      h.base.user.update({ where: { id: account.id }, data: { externalRole: ExternalRole.ENGINEER } }),
    ).rejects.toThrow(/cannot change/);
    await expect(
      h.base.user.update({ where: { id: account.id }, data: { kind: 'staff', externalRole: null } }),
    ).rejects.toThrow(/cannot change/);
    expect(await h.base.user.findUniqueOrThrow({ where: { id: account.id }, select: { kind: true, externalRole: true } })).toEqual({
      kind: 'external',
      externalRole: ExternalRole.LABORATORY,
    });

    // The account's ordinary changes, which write the row again, go through.
    await h.as(organizationId, () => update.execute(new UpdateUserCommand(account.id, { firstName: 'Labo', active: true }, admin.id)));
    expect(await h.base.user.findUniqueOrThrow({ where: { id: account.id }, select: { active: true, externalRole: true } })).toEqual({
      active: true,
      externalRole: ExternalRole.LABORATORY,
    });
  });
});
