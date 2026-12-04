import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '@nestjs/cqrs';
import { Locale, UserRole } from '@chantia/shared';
import { AccessSync } from '@shared/auth';
import { OrganizationRepositoryPort } from '../../domain/ports/organization-repository.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { InvitationIssuer } from '../services/invitation-issuer.service';
import { InviteUserCommand } from './invite-user.command';
import { InviteUserHandler } from './invite-user.handler';

/**
 * An invitation can say what the person will do, and where: those accesses
 * replace the base profile of the role — and are checked before the account is
 * made, so a refused profile leaves nothing behind.
 */

const users = { findByEmail: vi.fn(), save: vi.fn(async (user: unknown) => user) };
const organizations = { findById: vi.fn() };
const issuer = { issueFor: vi.fn() };
const events = { publish: vi.fn() };
const access = { fromRole: vi.fn(), forget: vi.fn(), check: vi.fn(), assign: vi.fn() };
const handler = new InviteUserHandler(
  users as unknown as UserRepositoryPort,
  organizations as unknown as OrganizationRepositoryPort,
  issuer as unknown as InvitationIssuer,
  events as unknown as EventBus,
  access as unknown as AccessSync,
);

const data = {
  email: 'Leila@Batimed.tn',
  firstName: 'Leila',
  lastName: 'Trabelsi',
  role: UserRole.WORKER,
  locale: Locale.FRENCH,
};
const ACCESSES = [{ profileId: 'sec', allWorksites: false, worksiteIds: ['rr'] }];

beforeEach(() => {
  vi.clearAllMocks();
  users.findByEmail.mockResolvedValue(null);
  organizations.findById.mockResolvedValue({ id: 'org', name: 'Batimed' });
  issuer.issueFor.mockResolvedValue({ invitationPath: '/invitation/t', expiresAt: new Date() });
});

describe('InviteUserHandler and accesses', () => {
  it('gives the invited account the accesses chosen with the invitation', async () => {
    const { user } = await handler.execute(new InviteUserCommand('org', { ...data, accesses: ACCESSES }, 'me'));

    expect(access.check).toHaveBeenCalledWith(ACCESSES);
    expect(access.assign).toHaveBeenCalledWith('org', user.id, ACCESSES);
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
});
