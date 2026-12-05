import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { atOnce, harness, ROUNDS } from './harness';

const h = harness();

afterAll(async () => {
  await h.base.$disconnect();
});

describe('an invitation accepted while it is cancelled', () => {
  it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
    'ends one way or the other, never both: accepted with a password, or cancelled without one (round %i)',
    async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN, password: false }]);
    const [admin, invitee] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
    const invitationId = randomUUID();
    await h.base.invitation.create({
      data: {
        id: invitationId,
        userId: invitee.id,
        tokenHash: `hash-${invitationId}`,
        expiresAt: new Date(Date.now() + 3_600_000),
        invitedById: admin.id,
      },
    });
    await h.withCode(invitationId);

    const now = new Date();
    const [acceptance, revocation] = await atOnce<boolean | number>([
      () => h.as(organizationId, () => h.invitations.acceptWithPassword(invitationId, `hash-${invitationId}`, invitee.id, 'scrypt$chosen', now, `code-${invitationId}`)),
      () => h.as(organizationId, () => h.invitations.revokeOutstandingFor(invitee.id, now)),
    ]);
    if (acceptance?.status !== 'fulfilled' || revocation?.status !== 'fulfilled') {
      throw new Error('neither should fail');
    }
    const [accepted, revoked] = [acceptance.value, revocation.value];

    const user = await h.base.person.findFirstOrThrow({ where: { accounts: { some: { id: invitee.id } } } });
    const invitation = await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } });
    if (accepted) {
      expect(revoked).toBe(0);
      expect(user.passwordHash).toBe('scrypt$chosen');
      expect(invitation.acceptedAt).not.toBeNull();
    } else {
      expect(revoked).toBe(1);
      expect(user.passwordHash).toBeNull();
      expect(invitation.acceptedAt).toBeNull();
    }
    },
  );

  it('is never reopened by a resend once accepted', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN, password: false }]);
    const [admin, invitee] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
    const invitationId = randomUUID();
    await h.base.invitation.create({
      data: {
        id: invitationId,
        userId: invitee.id,
        tokenHash: `hash-${invitationId}`,
        expiresAt: new Date(Date.now() + 3_600_000),
        invitedById: admin.id,
      },
    });
    await h.withCode(invitationId);
    const now = new Date();
    await h.as(organizationId, () => h.invitations.acceptWithPassword(invitationId, `hash-${invitationId}`, invitee.id, 'scrypt$chosen', now, `code-${invitationId}`));

    await expect(
      h.as(organizationId, () => h.invitations.reissue(invitationId, 'new-hash', new Date(Date.now() + 3_600_000), new Date(), 5)),
    ).resolves.toBe('not-pending');
    const invitation = await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } });
    expect(invitation.acceptedAt).not.toBeNull();
    expect(invitation.tokenHash).toBe(`hash-${invitationId}`);
  });
});
