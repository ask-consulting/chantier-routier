import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ACCESS_REQUEST_REPOSITORY_PORT, AccessRequestRepositoryPort } from '@src/app/access-request/domain/ports/access-request-repository.port';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { INVITATION_REPOSITORY_PORT, InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';
import { REFRESH_TOKEN_REPOSITORY_PORT, RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import { reportError } from '@shared/error-tracking';

/** The cron job's name, as the scheduler registers it. */
export const DAILY_PURGE_JOB = 'daily-purge';

/**
 * Once a day, what can no longer be used is removed (#149): invitations past
 * their date, the wrong-code counts (#126) a day past their window and their
 * last reset, the refresh tokens past theirs, the files sent for a business
 * row that never claimed them — a receipt without its expense — and the
 * access requests of the showcase after twelve months (docs/39 §3).
 *
 * Idempotent and unlocked on purpose: two instances that both run it delete
 * the same rows once between them, and the second finds nothing — a lock
 * would cost more than the duplicate. Logged by count only, never a row.
 *
 * Also once at start-up: an instance asleep at 03:00 (Render's free tier)
 * would otherwise never purge.
 */
@Injectable()
export class DailyPurge implements OnApplicationBootstrap {
  private readonly logger = new Logger(DailyPurge.name);

  constructor(
    @Inject(INVITATION_REPOSITORY_PORT) private readonly invitations: InvitationRepositoryPort,
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT) private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(FILE_STORE) private readonly files: Pick<FileStore, 'purgeUnclaimed'>,
    @Inject(ACCESS_REQUEST_REPOSITORY_PORT) private readonly accessRequests: Pick<AccessRequestRepositoryPort, 'deleteExpired'>,
  ) {}

  /**
   * At start-up, without waiting: the API listens at once, and a purge that
   * fails is logged, never thrown — `run` catches each part.
   */
  onApplicationBootstrap(): void {
    void this.run();
  }

  /** At 03:00, Tunis time: no one is inviting anyone, nor signing in, then. */
  @Cron('0 3 * * *', { name: DAILY_PURGE_JOB, timeZone: 'Africa/Tunis' })
  async run(): Promise<void> {
    // Each on its own: one failing does not keep the other from running.
    await this.purge('expired invitation(s), and the stale wrong-code counts', () => this.invitations.deleteExpired());
    await this.purge('expired refresh token(s)', () => this.refreshTokens.deleteExpired());
    await this.purge('file(s) sent and never claimed — a receipt without its expense', () => this.files.purgeUnclaimed());
    await this.purge('access request(s) kept long enough', () => this.accessRequests.deleteExpired());
  }

  private async purge(what: string, work: () => Promise<number>): Promise<void> {
    try {
      this.logger.log(`Daily purge: ${await work()} ${what}`);
    } catch (error) {
      // Tomorrow's run tries again; a failure here must not take the API down.
      this.logger.error(`Daily purge failed (${what}): ${error instanceof Error ? error.message : 'unknown error'}`);
      reportError(error, 'daily-purge');
    }
  }
}
