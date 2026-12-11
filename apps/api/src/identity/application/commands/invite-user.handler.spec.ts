import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '@nestjs/cqrs';
import { ExternalRole, Locale, UserKind, UserRole } from '@chantia/shared';
import { AccessSync } from '@shared/auth';
import { WorkerLookup } from '@shared/workers/worker-lookup.port';
import { OrganizationRepositoryPort } from '../../domain/ports/organization-repository.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { InvitationIssuer } from '../services/invitation-issuer.service';
import { InviteUserCommand } from './invite-user.command';
import {
  EmailAlreadyUsedException,
  ExternalWithoutAccessException,
  PersonGoneException,
  RoleWithoutProfileException,
  UnknownWorkerException,
} from '../../domain/exceptions/identity.exceptions';
import { InviteUserHandler } from './invite-user.handler';

/**
 * An invitation can say what the person will do, and where: those accesses
 * replace the base profile of the role — and are checked before the account is
 * made, so a refused profile leaves nothing behind.
 */

const users = {
  findByEmail: vi.fn(),
  findPersonIdByEmail: vi.fn(),
  save: vi.fn(async (user: unknown) => user),
  addAccount: vi.fn(async (user: unknown) => user),
};
const organizations = { findById: vi.fn() };
const issuer = { issueFor: vi.fn() };
const events = { publish: vi.fn() };
const access = { fromRole: vi.fn(), forget: vi.fn(), check: vi.fn(), assign: vi.fn(), assertMayManage: vi.fn() };
/** Worker « w-1 » is the company's; any other id is not. */
const workers = { isCompanyWorker: vi.fn(async (id: string) => id === 'w-1') };
const handler = new InviteUserHandler(
  users as unknown as UserRepositoryPort,
  organizations as unknown as OrganizationRepositoryPort,
  issuer as unknown as InvitationIssuer,
  events as unknown as EventBus,
  access as unknown as AccessSync,
  workers as unknown as WorkerLookup,
);

const data = {
  email: 'Leila@Batimed.tn',
  firstName: 'Leila',
  lastName: 'Trabelsi',
  role: UserRole.FOREMAN,
  locale: Locale.FRENCH,
};
const ACCESSES = [{ profileId: 'sec', allWorksites: false, worksiteIds: ['rr'] }];

beforeEach(() => {
  vi.clearAllMocks();
  workers.isCompanyWorker.mockImplementation(async (id: string) => id === 'w-1');
  access.assertMayManage.mockResolvedValue(undefined);
  users.findByEmail.mockResolvedValue(null);
  users.findPersonIdByEmail.mockResolvedValue(null);
  organizations.findById.mockResolvedValue({ id: 'org', name: 'Batimed' });
  issuer.issueFor.mockResolvedValue({ invitationPath: '/invitation/t', expiresAt: new Date() });
});

describe('InviteUserHandler and accesses', () => {
  it('gives the invited account the accesses chosen with the invitation', async () => {
    const { user } = await handler.execute(new InviteUserCommand('org', { ...data, accesses: ACCESSES }, 'me'));

    expect(access.check).toHaveBeenCalledWith(ACCESSES, { external: false, externalRole: null });
    expect(access.assign).toHaveBeenCalledWith('org', user.id, ACCESSES, { external: false, externalRole: null, invitedById: 'me' });
    expect(access.check.mock.invocationCallOrder[0]).toBeLessThan(users.save.mock.invocationCallOrder[0]!);
  });

  it('creates nothing when a profile is refused', async () => {
    access.check.mockRejectedValueOnce(new Error('unknown profile'));

    await expect(
      handler.execute(new InviteUserCommand('org', { ...data, accesses: ACCESSES }, 'me')),
    ).rejects.toThrow('unknown profile');
    expect(users.save).not.toHaveBeenCalled();
  });

  it('leaves the role’s base profile when no access is chosen', async () => {
    await handler.execute(new InviteUserCommand('org', data, 'me'));

    expect(access.check).not.toHaveBeenCalled();
    expect(access.assign).not.toHaveBeenCalled();
  });

  it('takes worker — sent or by default — only with accesses: it has no base profile (PO, 2026-12-11)', async () => {
    for (const sent of [{ ...data, role: UserRole.WORKER }, { ...data, role: undefined }, { ...data, role: UserRole.WORKER, accesses: [] }]) {
      const refused = await handler.execute(new InviteUserCommand('org', sent, 'me')).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(RoleWithoutProfileException);
      expect((refused as RoleWithoutProfileException).fieldErrors).toEqual([expect.objectContaining({ field: 'accesses', code: 'access.errors.roleWithoutProfile' })]);
    }
    expect(users.save).not.toHaveBeenCalled();
    // With a profile chosen: what the web sends for a profile of the company's own.
    await handler.execute(new InviteUserCommand('org', { ...data, role: UserRole.WORKER, accesses: ACCESSES }, 'me'));
    expect(users.save).toHaveBeenCalledTimes(1);
  });

  it('invites an outside party with its accesses, checked against the boundary — never a role nor a worker', async () => {
    const { user } = await handler.execute(
      new InviteUserCommand(
        'org',
        { ...data, role: UserRole.ADMIN, workerId: 'w-1', externalRole: ExternalRole.ENGINEER, accesses: ACCESSES },
        'me',
      ),
    );

    expect(access.check).toHaveBeenCalledWith(ACCESSES, { external: true, externalRole: ExternalRole.ENGINEER });
    expect(access.assign).toHaveBeenCalledWith('org', user.id, ACCESSES, {
      external: true,
      externalRole: ExternalRole.ENGINEER,
      invitedById: 'me',
    });
    expect(user).toMatchObject({ externalRole: ExternalRole.ENGINEER, role: UserRole.WORKER, workerId: null });
    expect(user.kind).toBe(UserKind.EXTERNAL);
    // Naming the engineer is asked of the administrators' rule, like any role that opens more (4b).
    expect(access.assertMayManage).toHaveBeenCalledWith('me', null, {
      role: undefined,
      accesses: ACCESSES,
      externalRole: ExternalRole.ENGINEER,
    });
  });

  it('refuses an outside party without accesses, before the account exists', async () => {
    await expect(
      handler.execute(new InviteUserCommand('org', { ...data, externalRole: ExternalRole.OWNER }, 'me')),
    ).rejects.toBeInstanceOf(ExternalWithoutAccessException);
    expect(users.save).not.toHaveBeenCalled();
  });

  it('refuses the address of an account that exists elsewhere, without saying where', async () => {
    users.findByEmail.mockResolvedValueOnce({ id: 'someone-elsewhere' });
    await expect(
      handler.execute(new InviteUserCommand('org', { ...data, externalRole: ExternalRole.LABORATORY, accesses: ACCESSES }, 'me')),
    ).rejects.toBeInstanceOf(EmailAlreadyUsedException);
    expect(users.save).not.toHaveBeenCalled();
  });

  it('lets only an administrator invite an administrator — by role or by profile', async () => {
    access.assertMayManage.mockRejectedValue(new Error('administrators only'));

    await expect(
      handler.execute(new InviteUserCommand('org', { ...data, role: UserRole.ADMIN }, 'secretary')),
    ).rejects.toThrow('administrators only');
    expect(access.assertMayManage).toHaveBeenCalledWith('secretary', null, {
      role: UserRole.ADMIN,
      accesses: undefined,
      externalRole: null,
    });
    expect(users.save).not.toHaveBeenCalled();

    await expect(
      handler.execute(new InviteUserCommand('org', { ...data, accesses: ACCESSES }, 'secretary')),
    ).rejects.toThrow('administrators only');
    expect(access.assertMayManage).toHaveBeenLastCalledWith('secretary', null, {
      role: UserRole.FOREMAN,
      accesses: ACCESSES,
      externalRole: null,
    });
    expect(users.save).not.toHaveBeenCalled();
  });

  it('links the account to a worker of the company only — another company’s reads as unknown', async () => {
    await expect(
      handler.execute(new InviteUserCommand('org', { ...data, workerId: 'elsewhere' }, 'me')),
    ).rejects.toBeInstanceOf(UnknownWorkerException);
    expect(users.save).not.toHaveBeenCalled();

    const { user } = await handler.execute(new InviteUserCommand('org', { ...data, workerId: 'w-1' }, 'me'));
    expect(user.workerId).toBe('w-1');
  });

  it('makes a staff account when the outside role is null — only a named role makes an outside party', async () => {
    const { user } = await handler.execute(
      new InviteUserCommand('org', { ...data, externalRole: null as unknown as ExternalRole }, 'me'),
    );

    expect(user.kind).toBe(UserKind.STAFF);
    expect(access.check).not.toHaveBeenCalled();
  });

  it('gives a person who signs in elsewhere a second account here — under the name typed, their person untouched', async () => {
    users.findPersonIdByEmail.mockResolvedValueOnce('person-elsewhere');

    const { user } = await handler.execute(new InviteUserCommand('org', data, 'me'));

    expect(users.addAccount).toHaveBeenCalledTimes(1);
    expect(users.save).not.toHaveBeenCalled();
    expect(user).toMatchObject({ personId: 'person-elsewhere', firstName: 'Leila', lastName: 'Trabelsi', passwordHash: null });
  });

  it('still refuses an address that already has an account in this company', async () => {
    users.findByEmail.mockResolvedValueOnce({ id: 'here' });

    await expect(handler.execute(new InviteUserCommand('org', data, 'me'))).rejects.toBeInstanceOf(EmailAlreadyUsedException);
    expect(users.addAccount).not.toHaveBeenCalled();
  });

  it('joins the person another company made at the same instant — no 409 for an address with no account here', async () => {
    // Both saw no person; the other company's insert landed first.
    users.save.mockRejectedValueOnce(new EmailAlreadyUsedException('leila@batimed.tn'));
    users.findPersonIdByEmail.mockResolvedValueOnce(null).mockResolvedValueOnce('made-meanwhile');

    const { user } = await handler.execute(new InviteUserCommand('org', data, 'me'));

    expect(users.addAccount).toHaveBeenCalledTimes(1);
    expect(user.personId).toBe('made-meanwhile');
  });

  it('makes a new person when the known one was removed meanwhile', async () => {
    users.findPersonIdByEmail.mockResolvedValueOnce('removed');
    users.addAccount.mockRejectedValueOnce(new PersonGoneException());

    const { user } = await handler.execute(new InviteUserCommand('org', data, 'me'));

    expect(users.save).toHaveBeenCalledTimes(1);
    expect(user.personId).toBe(user.id);
  });
});
