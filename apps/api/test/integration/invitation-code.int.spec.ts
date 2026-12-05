import { createHash, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { SendNotificationCommand } from '../../src/app/notification/application/commands/send-notification.command';
import { AcceptInvitationCommand } from '../../src/identity/application/commands/accept-invitation.command';
import { AcceptInvitationHandler } from '../../src/identity/application/commands/accept-invitation.handler';
import { INVITATION_CODE, InvitationCodes } from '../../src/identity/application/services/invitation-code.service';
import { InvitationIssuer } from '../../src/identity/application/services/invitation-issuer.service';
import { ResetInvitationCodeTriesCommand } from '../../src/identity/application/commands/reset-invitation-code-tries.command';
import { ResetInvitationCodeTriesHandler } from '../../src/identity/application/commands/reset-invitation-code-tries.handler';
import { AdministratorsOnlyException } from '../../src/app/access/domain/access.exceptions';
import { User } from '../../src/identity/domain/entities/user.entity';
import { CODE_COUNT_KEPT_MS } from '../../src/identity/infrastructure/repositories/invitation.repository';
import {
  InvalidInvitationCodeException,
  InvitationNotPendingException,
  TooManyInvitationCodeTriesException,
  WeakPasswordException,
} from '../../src/identity/domain/exceptions/identity.exceptions';
import { atOnce, harness } from './harness';

/**
 * #126: the link alone accepts nothing. Whoever holds it — the inviting
 * administrator first of all, who is handed it to copy — may ask for the code,
 * which goes to the invited address only; without it, the invitation stays.
 */
describe('the code sent to an invited address', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  const CODES = new InvitationCodes({ getOrThrow: () => ({ accessTokenSecret: 'int-secret' }) } as never);
  const sha = (token: string) => createHash('sha256').update(token).digest('hex');
  const tokens = {
    issueInvitationToken: () => {
      const token = `tok-${randomUUID()}`;
      return { token, tokenHash: sha(token), expiresAt: new Date(Date.now() + 86_400_000) };
    },
    hashToken: sha,
  };

  /** B's administrator invites a new person; what each side ends up holding. */
  async function scene() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN, password: false }]);
    const [admin, invitee] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
    const mailbox: SendNotificationCommand[] = [];
    const issuer = new InvitationIssuer(
      h.invitations,
      { findById: async () => ({ id: organizationId, name: 'B' }) } as never,
      tokens as never,
      { executeDetached: (command: SendNotificationCommand) => mailbox.push(command) } as never,
      { getOrThrow: () => ({ webAppUrl: 'https://app' }) } as never,
      h.users,
      CODES,
    );
    const accept = new AcceptInvitationHandler(
      h.invitations,
      h.users,
      { hash: async (plain: string) => `scrypt:${plain}`, verify: async () => false, simulateVerify: async () => undefined } as never,
      tokens as never,
      { issueFor: async () => ({ accessToken: 'session' }) } as never,
      { getOrThrow: () => ({ minPasswordLength: 10 }) } as never,
      CODES,
    );
    // What the administrator is handed: the link, to copy.
    const handed = await h.as(organizationId, () => issuer.issueFor(invitee, admin.id));
    const token = handed.invitationPath.split('/').pop()!;
    const invitationId = (await h.base.invitation.findFirstOrThrow({ where: { userId: invitee.id, acceptedAt: null } })).id;
    return { organizationId, admin, invitee, issuer, accept, handed, token, invitationId, mailbox };
  }
  const codesSent = (mailbox: SendNotificationCommand[]) => mailbox.filter((sent) => sent.subject === 'invitation_code');

  it('the administrator asks for the code: it goes to the invited address, and the administrator sees it nowhere', async () => {
    const { organizationId, invitee, issuer, accept, handed, token, invitationId, mailbox } = await scene();

    await issuer.sendCode(token);

    const [sent] = codesSent(mailbox);
    expect(sent?.recipient.email).toBe(invitee.email);
    expect(sent?.secrets).toEqual(['code']);
    const code = sent!.data.code!;
    // Not in what the administrator was handed, nor in the invitations list.
    expect(JSON.stringify(handed)).not.toContain(code);
    const listed = await h.as(organizationId, () => h.invitations.search({ organizationId }));
    expect(JSON.stringify(listed)).not.toContain(code);
    // Only its HMAC is kept.
    expect((await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } })).codeHash).not.toContain(code);

    // The link alone, with a guess: nothing accepted.
    await expect(accept.execute(new AcceptInvitationCommand(token, '000000', 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
    expect((await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } })).acceptedAt).toBeNull();

    // The invited person, with the code from their mailbox: accepted.
    await expect(accept.execute(new AcceptInvitationCommand(token, code, 'Un-Mot-De-Passe-42!', null))).resolves.toBeDefined();
    const after = await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } });
    expect(after.acceptedAt).not.toBeNull();
    expect(after.codeHash).toBeNull();
  });

  it('the new person confirms or corrects their name (#132): theirs from then on, what they left out the invitation’s', async () => {
    const { invitee, issuer, accept, token, mailbox } = await scene();
    const invited = await h.base.user.findUniqueOrThrow({ where: { id: invitee.id }, select: { invitedLastName: true } });
    await issuer.sendCode(token);
    const code = codesSent(mailbox)[0]!.data.code!;

    // A name is no password.
    await expect(
      accept.execute(new AcceptInvitationCommand(token, code, 'Mohamed-Salah', null, { firstName: 'Mohamed-Salah' })),
    ).rejects.toBeInstanceOf(WeakPasswordException);

    await accept.execute(new AcceptInvitationCommand(token, code, 'Un-Mot-De-Passe-42!', null, { firstName: '  Mohamed-Salah ' }));
    const person = await h.base.person.findFirstOrThrow({ where: { accounts: { some: { id: invitee.id } } } });
    expect(person.firstName).toBe('Mohamed-Salah');
    expect(person.lastName).toBe(invited.invitedLastName);
  });

  it('a resend by the administrator voids the code in flight', async () => {
    const { organizationId, admin, invitee, issuer, accept, token, invitationId, mailbox } = await scene();
    await issuer.sendCode(token);
    const code = codesSent(mailbox)[0]!.data.code!;

    const resent = await h.as(organizationId, () => issuer.issueFor(invitee, admin.id, { replacing: invitationId }));
    expect(JSON.stringify(resent)).not.toContain(code);
    const newToken = resent.invitationPath.split('/').pop()!;

    await expect(accept.execute(new AcceptInvitationCommand(newToken, code, 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
  });

  it('sends at most 3 codes an hour, and 10 over the invitation’s life', async () => {
    const { token, invitationId, issuer, mailbox } = await scene();

    for (let i = 0; i < 5; i += 1) {
      await issuer.sendCode(token);
    }
    expect(codesSent(mailbox)).toHaveLength(INVITATION_CODE.perHour);

    // An hour on, but ten sent already: no more, an administrator resends it.
    await h.base.invitation.update({
      where: { id: invitationId },
      data: { codeSentAt: [new Date(Date.now() - 7_200_000)], codesSent: INVITATION_CODE.perInvitation },
    });
    await issuer.sendCode(token);
    expect(codesSent(mailbox)).toHaveLength(INVITATION_CODE.perHour);
  });

  it('allows 5 tries on a code, even made all at once — then even the right one is refused', async () => {
    const { token, invitationId, issuer, accept, mailbox } = await scene();
    await issuer.sendCode(token);
    const code = codesSent(mailbox)[0]!.data.code!;
    const wrong = code === '000000' ? '111111' : '000000';

    await atOnce(
      Array.from({ length: 12 }, () => () => accept.execute(new AcceptInvitationCommand(token, wrong, 'Un-Mot-De-Passe-42!', null))),
    );

    expect((await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } })).codeAttempts).toBe(INVITATION_CODE.maxAttempts);
    await expect(accept.execute(new AcceptInvitationCommand(token, code, 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
  });

  it('neither resending nor deleting and inviting again starts the count over: 20 wrong codes per address, then even the right one is refused', async () => {
    const { organizationId, admin, invitee, issuer, accept, mailbox } = await scene();
    const email = invitee.email;
    const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000');
    let account = invitee;

    // Four rounds: the even ones resend, the odd ones delete the account and invite the address again.
    for (let round = 0; round < 4; round += 1) {
      if (round % 2 === 1) {
        await h.as(organizationId, () => h.users.delete(account.id));
        account = await h.as(organizationId, () =>
          h.users.save(User.create({ id: randomUUID(), organizationId, email, firstName: 'Encore', lastName: 'Invité', role: UserRole.FOREMAN })),
        );
      }
      const pending = await h.base.invitation.findFirst({ where: { userId: account.id, acceptedAt: null } });
      const handed = await h.as(organizationId, () =>
        issuer.issueFor(account, admin.id, pending ? { replacing: pending.id } : {}),
      );
      const link = handed.invitationPath.split('/').pop()!;
      await issuer.sendCode(link);
      const code = codesSent(mailbox).at(-1)!.data.code!;
      for (let attempt = 0; attempt < INVITATION_CODE.maxAttempts; attempt += 1) {
        await expect(accept.execute(new AcceptInvitationCommand(link, wrongFor(code), 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
          InvalidInvitationCodeException,
        );
      }
    }

    // Deleted and invited once more, a fresh code — and the right one: refused, the address's allowance is spent.
    await h.as(organizationId, () => h.users.delete(account.id));
    account = await h.as(organizationId, () =>
      h.users.save(User.create({ id: randomUUID(), organizationId, email, firstName: 'Dernier', lastName: 'Essai', role: UserRole.FOREMAN })),
    );
    const last = await h.as(organizationId, () => issuer.issueFor(account, admin.id));
    const link = last.invitationPath.split('/').pop()!;
    await issuer.sendCode(link);
    const right = codesSent(mailbox).at(-1)!.data.code!;
    await expect(accept.execute(new AcceptInvitationCommand(link, right, 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      TooManyInvitationCodeTriesException,
    );
    const counted = await h.base.invitationCodeFailure.findUniqueOrThrow({
      where: { organizationId_addressKey: { organizationId, addressKey: CODES.addressKey(email) } },
    });
    expect(counted.failures).toBe(INVITATION_CODE.perAddress);
    // Keyed by the address's HMAC, never the address.
    expect(counted.addressKey).not.toContain(email.split('@')[0]);
  });

  it('counts nothing against the address without a live code — holding the link locks nobody out', async () => {
    const { organizationId, accept, token } = await scene();

    for (let attempt = 0; attempt < 30; attempt += 1) {
      await expect(accept.execute(new AcceptInvitationCommand(token, '000000', 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
        InvalidInvitationCodeException,
      );
    }
    expect(await h.base.invitationCodeFailure.findMany({ where: { organizationId } })).toEqual([]);
  });

  it('counts per inviting company: one company spending an address leaves another company’s invitation of it untouched', async () => {
    const a = await scene();
    const b = await scene();
    const email = a.invitee.email;
    // B invites the very address A invited.
    const person = await h.base.person.findFirstOrThrow({ where: { accounts: { some: { id: a.invitee.id } } }, select: { id: true } });
    const inB = await h.as(b.organizationId, () =>
      h.users.addAccount(
        User.create({ id: randomUUID(), organizationId: b.organizationId, personId: person.id, email, firstName: 'Même', lastName: 'Adresse', role: UserRole.FOREMAN }),
      ),
    );
    const handedB = await h.as(b.organizationId, () => b.issuer.issueFor(inB, b.admin.id));
    const linkB = handedB.invitationPath.split('/').pop()!;

    // A's whole allowance spent on that address.
    for (let attempt = 0; attempt < INVITATION_CODE.perAddress; attempt += 1) {
      await expect(
        h.invitations.spendAddressCodeTry({ organizationId: a.organizationId, key: CODES.addressKey(email) }, new Date(), {
          max: INVITATION_CODE.perAddress,
          windowMs: INVITATION_CODE.perAddressWindowMs,
        }),
      ).resolves.toBe(true);
    }
    await a.issuer.sendCode(a.token);
    const codeA = codesSent(a.mailbox).at(-1)!.data.code!;
    await expect(a.accept.execute(new AcceptInvitationCommand(a.token, codeA, 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      TooManyInvitationCodeTriesException,
    );

    // Nor do resets cross: A clears its count, and B — the same address, the
    // same day, its invitation still pending — clears its own all the same.
    const reset = new ResetInvitationCodeTriesHandler(h.invitations, h.users, h.access, CODES);
    await h.as(a.organizationId, () => reset.execute(new ResetInvitationCodeTriesCommand(a.invitationId, a.organizationId, a.admin.id)));
    const invitationB = (await h.base.invitation.findFirstOrThrow({ where: { userId: inB.id, acceptedAt: null } })).id;
    await expect(
      h.as(b.organizationId, () => reset.execute(new ResetInvitationCodeTriesCommand(invitationB, b.organizationId, b.admin.id))),
    ).resolves.toBeUndefined();

    // B's invitation of the same address: its right code is taken, nothing of A's weighs on it.
    await b.issuer.sendCode(linkB);
    const codeB = codesSent(b.mailbox).at(-1)!.data.code!;
    await expect(b.accept.execute(new AcceptInvitationCommand(linkB, codeB, 'Un-Mot-De-Passe-42!', null))).resolves.toBeDefined();
  });

  it('keeps a wrong-code count as long as its window and its reset interval', () => {
    expect(CODE_COUNT_KEPT_MS).toBe(INVITATION_CODE.perAddressWindowMs);
    expect(CODE_COUNT_KEPT_MS).toBe(INVITATION_CODE.resetIntervalMs);
  });

  it('sweeps the counts a day past both their window and their last reset — and keeps the others', async () => {
    const { organizationId } = await scene();
    const now = new Date();
    const old = new Date(now.getTime() - 25 * 3_600_000);
    const recent = new Date(now.getTime() - 3_600_000);
    const rows = { gone: randomUUID(), counting: randomUUID(), resetToday: randomUUID() };
    await h.base.invitationCodeFailure.createMany({
      data: [
        { organizationId, addressKey: rows.gone, failures: 20, since: old, lastResetAt: old },
        { organizationId, addressKey: rows.counting, failures: 3, since: recent },
        { organizationId, addressKey: rows.resetToday, failures: 0, since: null, lastResetAt: recent },
      ],
    });

    await h.invitations.deleteExpired(now);

    const left = await h.base.invitationCodeFailure.findMany({ where: { organizationId }, select: { addressKey: true } });
    expect(left.map((row) => row.addressKey).sort()).toEqual([rows.counting, rows.resetToday].sort());
  });

  it('clears only a pending invitation’s count — an accepted one is closed', async () => {
    const { organizationId, admin, issuer, accept, token, invitationId, mailbox } = await scene();
    await issuer.sendCode(token);
    const code = codesSent(mailbox)[0]!.data.code!;
    await accept.execute(new AcceptInvitationCommand(token, code, 'Un-Mot-De-Passe-42!', null));
    const reset = new ResetInvitationCodeTriesHandler(h.invitations, h.users, h.access, CODES);

    await expect(
      h.as(organizationId, () => reset.execute(new ResetInvitationCodeTriesCommand(invitationId, organizationId, admin.id))),
    ).rejects.toBeInstanceOf(InvitationNotPendingException);
  });

  it('lets an administrator clear the address once a day — and nobody else', async () => {
    const { organizationId, admin, invitee, issuer, accept, token, invitationId, mailbox } = await scene();
    await issuer.sendCode(token);
    const code = codesSent(mailbox)[0]!.data.code!;
    await expect(accept.execute(new AcceptInvitationCommand(token, code === '000000' ? '111111' : '000000', 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
    const reset = new ResetInvitationCodeTriesHandler(h.invitations, h.users, h.access, CODES);

    await h.as(organizationId, () => reset.execute(new ResetInvitationCodeTriesCommand(invitationId, organizationId, admin.id)));
    const cleared = await h.base.invitationCodeFailure.findUniqueOrThrow({
      where: { organizationId_addressKey: { organizationId, addressKey: CODES.addressKey(invitee.email) } },
    });
    expect(cleared.failures).toBe(0);
    // Once a day.
    await expect(h.as(organizationId, () => reset.execute(new ResetInvitationCodeTriesCommand(invitationId, organizationId, admin.id)))).rejects.toMatchObject({
      status: 429,
    });
    // Not by anyone who is not an administrator — here, the invited account itself.
    await expect(
      h.as(organizationId, () => reset.execute(new ResetInvitationCodeTriesCommand(invitationId, organizationId, invitee.id))),
    ).rejects.toBeInstanceOf(AdministratorsOnlyException);
  });

  it('resends a link at most 5 times an hour', async () => {
    const { organizationId, admin, invitee, issuer, invitationId } = await scene();

    for (let i = 0; i < INVITATION_CODE.resendsPerHour; i += 1) {
      await h.as(organizationId, () => issuer.issueFor(invitee, admin.id, { replacing: invitationId }));
    }
    await expect(h.as(organizationId, () => issuer.issueFor(invitee, admin.id, { replacing: invitationId }))).rejects.toMatchObject({
      status: 429,
    });
  });

  it('sends nothing for a dead link — and says nothing either: the caller never waits on it', async () => {
    const { issuer, mailbox } = await scene();

    await issuer.sendCode('not-a-link');

    expect(codesSent(mailbox)).toHaveLength(0);
  });
});
