import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { SendNotificationCommand } from '@notification/application/commands/send-notification.command';
import { SendNotificationHandler } from '@notification/application/commands/send-notification.handler';
import {
  NotificationChannel,
  NotificationLocale,
  NotificationSubject,
} from '@notification/domain/notification.types';
import { InvitationStatus, invitationStatusOf } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { InvitationNotPendingException } from '../../domain/exceptions/identity.exceptions';
import { IdentityConfig } from '../../config/identity.config';
import { Invitation } from '../../domain/entities/invitation.entity';
import { User } from '../../domain/entities/user.entity';
import {
  INVITATION_REPOSITORY_PORT,
  InvitationRepositoryPort,
} from '../../domain/ports/invitation-repository.port';
import {
  ORGANIZATION_REPOSITORY_PORT,
  OrganizationRepositoryPort,
} from '../../domain/ports/organization-repository.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { USER_REPOSITORY_PORT, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { INVITATION_CODE, InvitationCodes } from './invitation-code.service';

/** Where the invitee lands. Kept next to the code that mints the link. */
export const INVITATION_PATH = '/invitation';

export interface IssuedInvitationLink {
  /** Shown once and never stored — the database holds only the hash. */
  invitationPath: string;
  expiresAt: Date;
}

export interface IssueOptions {
  /**
   * Refresh this invitation instead of opening a second one.
   *
   * A resend passes it, an invitation does not. Without it, the screen would
   * grow a line per attempt: the same person three times, twice in grey, which
   * says nothing an admin wants to know and buries the row that matters.
   */
  replacing?: string;
}

/**
 * The one place an invitation link comes into existence.
 *
 * Inviting somebody and resending their invitation differ entirely in *why* and
 * not at all in *what happens*: cancel whatever is outstanding, mint a token,
 * store its hash, send the mail. Two copies of that would drift — and the first
 * thing to drift would be the cancellation, leaving a forwarded old link alive
 * next to the new one. Same reason `SessionIssuer` exists.
 *
 * **A resend is a new link, not a re-sent one.** The clear-text token is not
 * kept anywhere, so the previous mail cannot be reproduced even in principle;
 * and it should not be, because a link whose window is nearly closed is exactly
 * what somebody asking for a resend is complaining about.
 *
 * **This service imports a business module**, which the wall around `identity/`
 * otherwise forbids. It is the deliberate, temporary exception documented in
 * `apps/api/eslint.config.mjs` and `docs/14` §5.2 — and it is now one file
 * instead of one handler, which is what keeps the exception from spreading.
 */
/** A link resent too often this hour: 429, in the shape of a domain error. */
function tooManyResends(): HttpException {
  const message = 'This invitation was resent too often: try again in an hour';
  return new HttpException(
    {
      message,
      errors: [{ field: 'invitation', code: 'invitations.errors.tooManyResends', message }],
      error: 'Too Many Requests',
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

@Injectable()
export class InvitationIssuer {
  constructor(
    @Inject(INVITATION_REPOSITORY_PORT)
    private readonly invitations: InvitationRepositoryPort,
    @Inject(ORGANIZATION_REPOSITORY_PORT)
    private readonly organizations: OrganizationRepositoryPort,
    @Inject(TOKEN_ISSUER_PORT)
    private readonly tokenIssuer: TokenIssuerPort,
    private readonly notifications: SendNotificationHandler,
    configService: ConfigService,
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    private readonly codes: InvitationCodes,
  ) {
    this.config = configService.getOrThrow<IdentityConfig>('identity');
  }

  private readonly config: IdentityConfig;
  private readonly logger = new Logger(InvitationIssuer.name);

  async issueFor(
    user: User,
    invitedById: string,
    options: IssueOptions = {},
  ): Promise<IssuedInvitationLink> {
    const organization = await this.organizations.findById(user.organizationId);
    if (!organization) {
      throw new ResourceNotFoundException('Organization', user.organizationId);
    }

    const token = this.tokenIssuer.issueInvitationToken();
    const now = new Date();
    if (options.replacing) {
      // The same row, so the list keeps one line per person — and its
      // `createdAt`, the date somebody was first invited. Rewritten only while
      // still pending: an invitation accepted a moment ago is never reopened.
      // A resend starts the code's own limits over (#126): resends are
      // limited themselves, in the same conditional write.
      const outcome = await this.invitations.reissue(
        options.replacing,
        token.tokenHash,
        token.expiresAt,
        now,
        INVITATION_CODE.resendsPerHour,
      );
      if (outcome === 'too-many') {
        throw tooManyResends();
      }
      if (outcome === 'not-pending') {
        // Say what it became: accepted, or expired, in the meantime.
        const current = await this.invitations.findById(options.replacing);
        throw new InvitationNotPendingException(current ? invitationStatusOf(current) : InvitationStatus.EXPIRED);
      }
    } else {
      // Any link already sent is closed first: re-inviting must not leave a
      // forwarded old link alive next to the new one.
      await this.invitations.revokeOutstandingFor(user.id, now);
      await this.invitations.save(
        Invitation.issue({
          id: randomUUID(),
          userId: user.id,
          tokenHash: token.tokenHash,
          expiresAt: token.expiresAt,
          invitedById,
        }),
      );
    }

    // The token in the fragment (#166): the browser never sends it, so no
    // host, proxy or Referer header ever sees it. The page reads it itself.
    const invitationPath = `${INVITATION_PATH}#${token.token}`;

    // Detached on purpose: the account exists whether or not the mail leaves,
    // and a resend that fails must say so in the log rather than roll anything
    // back. See docs/14 §5.1.
    this.notifications.executeDetached(
      new SendNotificationCommand(
        NotificationSubject.INVITATION,
        NotificationChannel.EMAIL,
        user.locale as unknown as NotificationLocale,
        { email: user.email, name: user.fullName },
        {
          firstName: user.firstName,
          organizationName: organization.name,
          invitationUrl: `${this.config.webAppUrl}${invitationPath}`,
          expiresAt: token.expiresAt.toISOString().slice(0, 10),
        },
        // The link accepts the invitation: never in a log.
        ['invitationUrl'],
      ),
    );

    return { invitationPath, expiresAt: token.expiresAt };
  }

  /**
   * A code for an invitation, sent to its address (#126) — when its link is
   * good, its account active and its limits allow; otherwise nothing, and no
   * one is told which. Only the code's HMAC is kept. The caller does not wait
   * for this: whatever it finds, the answer was already given.
   */
  async sendCode(token: string): Promise<void> {
    const invitation = await this.invitations.findByTokenHash(this.tokenIssuer.hashToken(token));
    if (!invitation?.isUsable()) {
      return;
    }
    const user = await this.users.findById(invitation.userId);
    if (!user?.active) {
      return;
    }
    const code = this.codes.issue();
    const issued = await this.invitations.issueCode(invitation.id, invitation.tokenHash, this.codes.hash(invitation.id, code), new Date(), {
      perHour: INVITATION_CODE.perHour,
      perInvitation: INVITATION_CODE.perInvitation,
      ttlMs: INVITATION_CODE.ttlMinutes * 60_000,
    });
    if (!issued) {
      return;
    }
    if (this.config.invitationCodeToConsole) {
      // Local development only, never in production (see readCodeToConsole).
      this.logger.warn(`[dev] invitation code for ${user.email}: ${code}`);
    }
    const organization = await this.organizations.findById(user.organizationId);
    this.notifications.executeDetached(
      new SendNotificationCommand(
        NotificationSubject.INVITATION_CODE,
        NotificationChannel.EMAIL,
        user.locale as unknown as NotificationLocale,
        { email: user.email, name: user.fullName },
        {
          code,
          organizationName: organization?.name ?? 'Chantia',
          minutes: String(INVITATION_CODE.ttlMinutes),
        },
        // The code, never in a log.
        ['code'],
      ),
    );
  }

}
