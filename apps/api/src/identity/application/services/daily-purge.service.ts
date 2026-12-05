import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { INVITATION_REPOSITORY_PORT, InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';

/**
 * Once a day, what can no longer be used is removed: invitations past their
 * date, and the wrong-code counts (#126) a day past their window and their
 * last reset (#149).
 *
 * Idempotent and unlocked on purpose: two instances that both run it delete
 * the same rows once between them, and the second finds nothing — a lock
 * would cost more than the duplicate. Logged by count only, never a row.
 */
@Injectable()
export class DailyPurge {
  private readonly logger = new Logger(DailyPurge.name);

  constructor(@Inject(INVITATION_REPOSITORY_PORT) private readonly invitations: InvitationRepositoryPort) {}

  /** At 03:00, Tunis time: no one is inviting anyone then. */
  @Cron('0 3 * * *', { name: 'daily-purge', timeZone: 'Africa/Tunis' })
  async run(at: Date = new Date()): Promise<void> {
    try {
      const invitations = await this.invitations.deleteExpired(at);
      this.logger.log(`Daily purge: ${invitations} expired invitation(s), and the stale wrong-code counts`);
    } catch (error) {
      // Tomorrow's run tries again; a failure here must not take the API down.
      this.logger.error(`Daily purge failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
