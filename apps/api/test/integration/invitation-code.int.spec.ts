import { createHash, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { SendNotificationCommand } from '../../src/app/notification/application/commands/send-notification.command';
import { AcceptInvitationCommand } from '../../src/identity/application/commands/accept-invitation.command';
import { AcceptInvitationHandler } from '../../src/identity/application/commands/accept-invitation.handler';
import { INVITATION_CODE, InvitationCodes } from '../../src/identity/application/services/invitation-code.service';
import { InvitationIssuer } from '../../src/identity/application/services/invitation-issuer.service';
import { InvalidInvitationCodeException } from '../../src/identity/domain/exceptions/identity.exceptions';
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

  it('resending does not start the count over: 20 wrong codes for the account, then even the right one is refused', async () => {
    const { organizationId, admin, invitee, issuer, accept, token, invitationId, mailbox } = await scene();
    let link = token;
    const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000');

    // Four rounds of « resend, a code, five wrong tries »: 20 wrong codes.
    for (let round = 0; round < 4; round += 1) {
      if (round > 0) {
        const resent = await h.as(organizationId, () => issuer.issueFor(invitee, admin.id, { replacing: invitationId }));
        link = resent.invitationPath.split('/').pop()!;
      }
      await issuer.sendCode(link);
      const code = codesSent(mailbox).at(-1)!.data.code!;
      for (let attempt = 0; attempt < INVITATION_CODE.maxAttempts; attempt += 1) {
        await expect(accept.execute(new AcceptInvitationCommand(link, wrongFor(code), 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
          InvalidInvitationCodeException,
        );
      }
    }

    // A fresh resend, a fresh code — and the right one: refused, the account's allowance is spent.
    const last = await h.as(organizationId, () => issuer.issueFor(invitee, admin.id, { replacing: invitationId }));
    link = last.invitationPath.split('/').pop()!;
    await issuer.sendCode(link);
    const right = codesSent(mailbox).at(-1)!.data.code!;
    await expect(accept.execute(new AcceptInvitationCommand(link, right, 'Un-Mot-De-Passe-42!', null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
    expect((await h.base.user.findUniqueOrThrow({ where: { id: invitee.id } })).codeFailures).toBe(INVITATION_CODE.perAccount);
    expect((await h.base.invitation.findUniqueOrThrow({ where: { id: invitationId } })).acceptedAt).toBeNull();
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
