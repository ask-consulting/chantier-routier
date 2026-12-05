import { Test } from '@nestjs/testing';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { describe, expect, it, vi } from 'vitest';
import { INVITATION_REPOSITORY_PORT } from '../../domain/ports/invitation-repository.port';
import { REFRESH_TOKEN_REPOSITORY_PORT } from '../../domain/ports/refresh-token-repository.port';
import { DAILY_PURGE_JOB, DailyPurge } from './daily-purge.service';

const failing = vi.fn(async (): Promise<number> => {
  throw new Error('database unavailable');
});

describe('DailyPurge (#149)', () => {
  it('removes expired invitations, stale wrong-code counts and expired refresh tokens, as of when it runs', async () => {
    const invitations = { deleteExpired: vi.fn(async () => 2) };
    const refreshTokens = { deleteExpired: vi.fn(async () => 5) };
    const at = new Date('2026-12-06T02:00:00Z');

    await new DailyPurge(invitations as never, refreshTokens as never).run(at);

    expect(invitations.deleteExpired).toHaveBeenCalledWith(at);
    expect(refreshTokens.deleteExpired).toHaveBeenCalledWith(at);
  });

  it('survives a failure — and one purge failing does not keep the other from running', async () => {
    const refreshTokens = { deleteExpired: vi.fn(async () => 0) };

    await expect(new DailyPurge({ deleteExpired: failing } as never, refreshTokens as never).run()).resolves.toBeUndefined();
    expect(refreshTokens.deleteExpired).toHaveBeenCalled();
  });

  /** Never seen running: the scheduler itself says it holds the job, daily at 03:00 Tunis time. */
  it('is registered with the scheduler when the module starts', async () => {
    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        DailyPurge,
        { provide: INVITATION_REPOSITORY_PORT, useValue: { deleteExpired: vi.fn(async () => 0) } },
        { provide: REFRESH_TOKEN_REPOSITORY_PORT, useValue: { deleteExpired: vi.fn(async () => 0) } },
      ],
    }).compile();
    await module.init();
    try {
      const job = module.get(SchedulerRegistry).getCronJob(DAILY_PURGE_JOB);
      expect(job.cronTime.source).toBe('0 3 * * *');
      expect(job.cronTime.timeZone).toBe('Africa/Tunis');
      // Next run at 03:00 in Tunis (UTC+1, no daylight saving): 02:00 UTC.
      expect(job.nextDate().toUTC().hour).toBe(2);
    } finally {
      await module.close();
    }
  });
});
