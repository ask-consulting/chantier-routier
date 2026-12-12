import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { Locale, UserRole } from '@chantia/shared';
import { AcceptInvitationCommand } from '../../src/identity/application/commands/accept-invitation.command';
import { AcceptInvitationHandler } from '../../src/identity/application/commands/accept-invitation.handler';
import { InvalidInvitationException } from '../../src/identity/domain/exceptions/identity.exceptions';
import { InviteUserCommand } from '../../src/identity/application/commands/invite-user.command';
import { InviteUserHandler } from '../../src/identity/application/commands/invite-user.handler';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { UserResponseDto } from '../../src/identity/presentation/dto/user-response.dto';
import { InvitationCodes } from '../../src/identity/application/services/invitation-code.service';
import { atOnce, harness, ROUNDS, STRONG_PASSWORD } from './harness';

/** The service that keeps a code's HMAC (#126), under a test secret. */
const CODES = new InvitationCodes({ getOrThrow: () => ({ accessTokenSecret: 'int-secret' }) } as never);

/**
 * PR 2b: a person P who signs in at A is invited by B under another name. B,
 * an administrator there, must learn nothing it did not type: not P's name,
 * not that P has a password, not when P last signed in — and its answer must
 * be the one an unknown address gets.
 */
describe('inviting a person who already has an account elsewhere', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  const invite = new InviteUserHandler(
    h.users,
    { findById: async (id: string) => ({ id, name: 'B' }) } as never,
    { issueFor: async () => ({ invitationPath: '/invitation/t', expiresAt: new Date('2027-01-01') }) } as never,
    { publish: () => undefined } as never,
    h.access,
    { isCompanyWorker: async () => false } as never,
  );
  const directory = new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant));

  async function scene() {
    const a = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const atA = a.accounts[1]!;
    const real = await h.base.person.findFirstOrThrow({ where: { accounts: { some: { id: atA.id } } } });
    await h.base.person.update({ where: { id: real.id }, data: { firstName: 'Sana', lastName: 'Mejri', lastLoginAt: new Date() } });
    const asB = <T>(work: () => Promise<T>) => h.as(b.organizationId, work);
    const typed = { firstName: 'Zz', lastName: 'Invitée', role: UserRole.FOREMAN, locale: Locale.FRENCH };
    const known = await asB(() => invite.execute(new InviteUserCommand(b.organizationId, { ...typed, email: real.email }, b.accounts[0]!.id)));
    const unknown = await asB(() =>
      invite.execute(new InviteUserCommand(b.organizationId, { ...typed, email: `${randomUUID()}@int.test` }, b.accounts[0]!.id)),
    );
    return { b, real, asB, known, unknown };
  }

  const leaks = (value: unknown) => /Sana|Mejri/.test(JSON.stringify(value));

  it('answers the invitation as it answers an unknown address — same shape, nothing of the person', async () => {
    const { known, unknown, real } = await scene();
    const [k, u] = [UserResponseDto.fromDomain(known.user), UserResponseDto.fromDomain(unknown.user)];

    expect(Object.keys(k).sort()).toEqual(Object.keys(u).sort());
    expect(k).toMatchObject({ firstName: 'Zz', lastName: 'Invitée', hasPassword: false, lastLoginAt: null, locale: 'fr' });
    expect(u).toMatchObject({ hasPassword: false, lastLoginAt: null });
    expect(leaks(k)).toBe(false);
    // Their person is untouched: still their name.
    expect(await h.base.person.findUniqueOrThrow({ where: { id: real.id } })).toMatchObject({ firstName: 'Sana', lastName: 'Mejri' });
  });

  it('shows B the typed name in its list, its detail, its search and its sort — never the person', async () => {
    const { asB, known } = await scene();

    const list = await asB(() => h.users.search({}));
    const detail = await asB(() => h.users.findById(known.user.id));
    expect(leaks(list.items.map((user) => UserResponseDto.fromDomain(user)))).toBe(false);
    expect(leaks(UserResponseDto.fromDomain(detail!))).toBe(false);
    expect(UserResponseDto.fromDomain(detail!)).toMatchObject({ hasPassword: false, lastLoginAt: null });

    // Searching the real name finds nothing; the typed one finds the invitation.
    expect((await asB(() => h.users.search({ filters: { search: 'Mejri' } }))).total).toBe(0);
    expect((await asB(() => h.users.search({ filters: { search: 'Sana' } }))).total).toBe(0);
    expect((await asB(() => h.users.search({ filters: { search: 'Invitée' } }))).items.map((user) => user.id)).toContain(known.user.id);

  });

  it('sorts B’s list on the typed name — renamed by B, still the typed one', async () => {
    const { asB, known, unknown } = await scene();
    // B renames its invitation « Aaron »: the account's typed name, not the person.
    await asB(() => h.users.change(known.user.id, { lastName: 'Aaron' }));

    const ids = (await asB(() => h.users.search({ sort: { field: 'lastName', order: 'asc' } }))).items.map((user) => user.id);
    // On « Aaron » it comes before « Invitée »; on the person's « Mejri » it would come after.
    expect(ids.indexOf(known.user.id)).toBeLessThan(ids.indexOf(unknown.user.id));
  });

  it('names the invitation by the typed name in a worksite’s team and every directory', async () => {
    const { asB, known } = await scene();

    const names = await asB(() => directory.activeNames([known.user.id]));
    expect(names).toEqual([{ id: known.user.id, firstName: 'Zz', lastName: 'Invitée' }]);
  });

  it('shows the person once they join', async () => {
    const { asB, known } = await scene();
    await h.base.user.update({ where: { id: known.user.id }, data: { joinedAt: new Date() } });

    const detail = await asB(() => h.users.findById(known.user.id));
    expect(detail).toMatchObject({ firstName: 'Sana', lastName: 'Mejri' });
  });

  async function withInvitation(accountId: string, invitedById: string) {
    const invitationId = randomUUID();
    await h.base.invitation.create({
      data: { id: invitationId, userId: accountId, tokenHash: `hash-${invitationId}`, expiresAt: new Date(Date.now() + 3_600_000), invitedById },
    });
    await h.withCode(invitationId);
    return invitationId;
  }

  it('joins with the existing password: the link spent once, the account usable, the person untouched', async () => {
    const { b, real, known } = await scene();
    const invitationId = await withInvitation(known.user.id, b.accounts[0]!.id);

    await expect(h.invitations.joinWithExistingAccount(invitationId, `hash-${invitationId}`, known.user.id, new Date(), `code-${invitationId}`)).resolves.toBe(true);
    // Spent: a second time does nothing.
    await expect(h.invitations.joinWithExistingAccount(invitationId, `hash-${invitationId}`, known.user.id, new Date(), `code-${invitationId}`)).resolves.toBe(false);

    const account = await h.base.user.findUniqueOrThrow({ where: { id: known.user.id }, include: { person: true } });
    expect(account.joinedAt).not.toBeNull();
    expect(account.person.passwordHash).toBe(real.passwordHash);
    expect((await h.access.standingOf(known.user.id)).active).toBe(true);
    // Their sign-in now opens it: used last.
    expect(account.lastUsedAt).not.toBeNull();
  });

  it('joins nothing for an account deactivated meanwhile — and spends no link', async () => {
    const { b, known } = await scene();
    const invitationId = await withInvitation(known.user.id, b.accounts[0]!.id);
    await h.base.user.update({ where: { id: known.user.id }, data: { active: false } });

    await expect(h.invitations.joinWithExistingAccount(invitationId, `hash-${invitationId}`, known.user.id, new Date(), `code-${invitationId}`)).resolves.toBe(false);
    expect((await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } })).acceptedAt).toBeNull();
    expect((await h.base.user.findUniqueOrThrow({ where: { id: known.user.id } })).joinedAt).toBeNull();
  });

  it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
    'two companies inviting one new address at once: both invitations, one person, no 409 (round %i)',
    async () => {
    const a = await h.company([{ role: UserRole.ADMIN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const email = `${randomUUID()}@int.test`;
    const typed = { firstName: 'Nour', lastName: 'Saidi', role: UserRole.FOREMAN, locale: Locale.FRENCH, email };

    const results = await atOnce<unknown>([
      () => h.as(a.organizationId, () => invite.execute(new InviteUserCommand(a.organizationId, typed, a.accounts[0]!.id))),
      () => h.as(b.organizationId, () => invite.execute(new InviteUserCommand(b.organizationId, typed, b.accounts[0]!.id))),
    ]);

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    const accounts = await h.base.user.findMany({ where: { person: { email } } });
    expect(accounts).toHaveLength(2);
    expect(new Set(accounts.map((account) => account.personId)).size).toBe(1);
    },
  );

  it('never finds an invitation by the person’s own name in B’s invitations — only by what B typed', async () => {
    const { b, asB, known } = await scene();
    const invitationId = randomUUID();
    await h.base.invitation.create({
      data: { id: invitationId, userId: known.user.id, tokenHash: `hash-${invitationId}`, expiresAt: new Date(Date.now() + 3_600_000), invitedById: b.accounts[0]!.id },
    });
    await h.withCode(invitationId);
    const search = (text: string) => asB(() => h.invitations.search({ organizationId: b.organizationId, search: text }));

    expect((await search('Mejri')).total).toBe(0);
    expect((await search('Sana')).total).toBe(0);
    expect((await search('San')).total).toBe(0);
    expect((await search('Invitée')).items.map((invitation) => invitation.id)).toEqual([invitationId]);
  });

  it('two companies inviting one new address: each sees its own typed name, renames it freely, and the person is untouched', async () => {
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const c = await h.company([{ role: UserRole.ADMIN }]);
    const email = `${randomUUID()}@int.test`;
    const asB = <T>(work: () => Promise<T>) => h.as(b.organizationId, work);
    const asC = <T>(work: () => Promise<T>) => h.as(c.organizationId, work);
    const atB = await asB(() =>
      invite.execute(new InviteUserCommand(b.organizationId, { email, firstName: 'Nour', lastName: 'De B', role: UserRole.FOREMAN, locale: Locale.FRENCH }, b.accounts[0]!.id)),
    );
    const atC = await asC(() =>
      invite.execute(new InviteUserCommand(c.organizationId, { email, firstName: 'Nour', lastName: 'De C', role: UserRole.FOREMAN, locale: Locale.FRENCH }, c.accounts[0]!.id)),
    );

    // B renames its invitation: no 409 telling it C invited the person too.
    await expect(asB(() => h.users.change(atB.user.id, { lastName: 'Renommé par B' }))).resolves.toMatchObject({ lastName: 'Renommé par B' });
    // C still sees what C typed — never B's name.
    expect(await asC(() => h.users.findById(atC.user.id))).toMatchObject({ lastName: 'De C' });
    // The person is as first made: nobody's rename wrote on it.
    const person = await h.base.person.findFirstOrThrow({ where: { email } });
    expect(person.lastName).toBe('De B');
  });

  it('« create my password » on a known person’s link: refused as an unusable link, and the link is not spent', async () => {
    const { b, real, known } = await scene();
    const token = `t-${randomUUID()}`;
    const invitationId = randomUUID();
    await h.base.invitation.create({
      data: { id: invitationId, userId: known.user.id, tokenHash: token, expiresAt: new Date(Date.now() + 3_600_000), invitedById: b.accounts[0]!.id },
    });
    // A real code this time: the one sent to the invited address, as its HMAC.
    await h.base.invitation.update({
      where: { id: invitationId },
      data: { codeHash: CODES.hash(invitationId, '042517'), codeExpiresAt: new Date(Date.now() + 900_000) },
    });
    const accept = new AcceptInvitationHandler(
      h.invitations,
      h.users,
      { hash: async (plain: string) => 'scrypt:' + plain, verify: async () => false, simulateVerify: async () => undefined } as never,
      { hashToken: (clear: string) => clear } as never,
      { issueFor: async () => ({}) } as never,
      { getOrThrow: () => ({ minPasswordLength: 10 }) } as never,
      CODES,
    );

    await expect(accept.execute(new AcceptInvitationCommand(token, '042517', STRONG_PASSWORD, null))).rejects.toBeInstanceOf(
      InvalidInvitationException,
    );
    expect((await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } })).acceptedAt).toBeNull();
    // Their password and their name, untouched.
    expect(await h.base.person.findUniqueOrThrow({ where: { id: real.id } })).toMatchObject({
      passwordHash: real.passwordHash,
      lastName: 'Mejri',
    });
  });
});
