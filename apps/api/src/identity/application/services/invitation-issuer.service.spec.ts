import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '@chantia/shared';
import { User } from '../../domain/entities/user.entity';
import { InvitationNotPendingException } from '../../domain/exceptions/identity.exceptions';
import { InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';
import { OrganizationRepositoryPort } from '../../domain/ports/organization-repository.port';
import { TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { InvitationIssuer } from './invitation-issuer.service';

/** Where a link comes into existence — and, on a resend, where one may not be reopened. */
function setup(reissued: boolean) {
  const invitations = {
    reissue: vi.fn(async (..._args: unknown[]) => (reissued ? 'reissued' : 'not-pending')),
    revokeOutstandingFor: vi.fn(async (..._args: unknown[]) => 0),
    save: vi.fn(async (invitation: unknown) => invitation),
    // What the row became meanwhile: accepted.
    findById: vi.fn(async (..._args: unknown[]) => ({ acceptedAt: new Date(), expiresAt: new Date(Date.now() + 1000) })),
  };
  const notifications = { executeDetached: vi.fn() };
  const issuer = new InvitationIssuer(
    invitations as unknown as InvitationRepositoryPort,
    { findById: async () => ({ id: 'org-1', name: 'Batimed' }) } as unknown as OrganizationRepositoryPort,
    {
      issueInvitationToken: () => ({ token: 'clear', tokenHash: 'hash', expiresAt: new Date('2026-12-10T23:30:00Z') }),
    } as unknown as TokenIssuerPort,
    notifications as never,
    { getOrThrow: () => ({ webAppUrl: 'https://app' }) } as unknown as ConfigService,
    {} as never,
    {} as never,
  );
  const user = User.create({
    id: 'user-1',
    organizationId: 'org-1',
    email: 'chef@b.tn',
    firstName: 'Leila',
    lastName: 'Trabelsi',
    role: UserRole.FOREMAN,
  });
  return { invitations, notifications, issuer, user };
}

describe('InvitationIssuer, on a resend', () => {
  it('rewrites the pending row — the repository closes the person’s other links with it', async () => {
    const { invitations, notifications, issuer, user } = setup(true);

    await expect(issuer.issueFor(user, 'admin-1', { replacing: 'inv-1' })).resolves.toMatchObject({
      // The token in the fragment, never in the path (#166).
      invitationPath: '/invitation#clear',
    });
    // And so in the mail: the browser never sends the fragment — no host, no Referer sees it.
    const mailed = notifications.executeDetached.mock.calls.at(-1)?.[0] as { data: { invitationUrl: string; expiresAt: string } };
    expect(mailed.data.invitationUrl).toMatch(/\/invitation#clear$/);
    // Its last day as it is in Tunis, half past midnight there.
    expect(mailed.data.expiresAt).toBe('2026-12-11');

    expect(invitations.reissue).toHaveBeenCalledWith('inv-1', 'hash', expect.any(Date), expect.any(Date), 5);
    // The other links close inside `reissue`, in its transaction.
    expect(invitations.revokeOutstandingFor).not.toHaveBeenCalled();
    expect(invitations.save).not.toHaveBeenCalled();
    expect(notifications.executeDetached).toHaveBeenCalledTimes(1);
  });

  it('never reopens an invitation accepted in the meantime — no link, no mail', async () => {
    const { invitations, notifications, issuer, user } = setup(false);

    const refusal = issuer.issueFor(user, 'admin-1', { replacing: 'inv-1' });
    await expect(refusal).rejects.toBeInstanceOf(InvitationNotPendingException);
    // It says what the invitation became, not a guess.
    await expect(refusal).rejects.toMatchObject({ message: expect.stringContaining('accepted') });
    expect(invitations.save).not.toHaveBeenCalled();
    expect(notifications.executeDetached).not.toHaveBeenCalled();
  });
});
