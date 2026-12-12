import { Test } from '@nestjs/testing';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_REQUEST_REPOSITORY_PORT } from '../../../app/access-request/domain/ports/access-request-repository.port';
import { FILE_STORE } from '../../../app/files/domain/file.ports';
import { INVITATION_REPOSITORY_PORT } from '../../domain/ports/invitation-repository.port';
import { REFRESH_TOKEN_REPOSITORY_PORT } from '../../domain/ports/refresh-token-repository.port';
import { DAILY_PURGE_JOB, DailyPurge } from './daily-purge.service';

const files = { purgeUnclaimed: vi.fn(async () => 0) };
const requests = { deleteExpired: vi.fn(async () => 0) };

const failing = vi.fn(async (): Promise<number> => {
  throw new Error('database unavailable');
});

describe('DailyPurge (#149)', () => {
  it('removes expired invitations, stale wrong-code counts and expired refresh tokens — each repository reads its own clock', async () => {
    const invitations = { deleteExpired: vi.fn(async () => 2) };
    const refreshTokens = { deleteExpired: vi.fn(async () => 5) };

    await new DailyPurge(invitations as never, refreshTokens as never, files as never, requests as never).run();

    expect(invitations.deleteExpired).toHaveBeenCalledWith();
    expect(refreshTokens.deleteExpired).toHaveBeenCalledWith();
     expect(files.purgeUnclaimed).toHaveBeenCalledWith();
  });

  it('purges the files never claimed, and the old access requests — even when the other purges fail', async () => {
    const unclaimed = { purgeUnclaimed: vi.fn(async () => 3) };
    const accessRequests = { deleteExpired: vi.fn(async () => 1) };
    await new DailyPurge({ deleteExpired: failing } as never, { deleteExpired: failing } as never, unclaimed as never, accessRequests as never).run();
    expect(unclaimed.purgeUnclaimed).toHaveBeenCalledTimes(1);
    expect(accessRequests.deleteExpired).toHaveBeenCalledWith();
  });

  it('survives a failure — and one purge failing does not keep the other from running', async () => {
    const refreshTokens = { deleteExpired: vi.fn(async () => 0) };

    await expect(new DailyPurge({ deleteExpired: failing } as never, refreshTokens as never, files as never, requests as never).run()).resolves.toBeUndefined();
    expect(refreshTokens.deleteExpired).toHaveBeenCalled();
  });

  it('purges at start-up too, without holding the start-up up — and a failure there takes nothing down', async () => {
    let finish: (count: number) => void = () => undefined;
    const slow = vi.fn(() => new Promise<number>((resolve) => (finish = resolve)));
    const refreshTokens = { deleteExpired: vi.fn(async () => 0) };
    const purge = new DailyPurge({ deleteExpired: slow } as never, refreshTokens as never, files as never, requests as never);

    // Returns at once, the purge still in flight.
    expect(purge.onApplicationBootstrap()).toBeUndefined();
    expect(slow).toHaveBeenCalledTimes(1);
    finish(0);
    await vi.waitFor(() => expect(refreshTokens.deleteExpired).toHaveBeenCalled());

    // A failing purge at start-up: no unhandled rejection, the other part still runs.
    const others = { deleteExpired: vi.fn(async () => 0) };
    new DailyPurge({ deleteExpired: failing } as never, others as never, files as never, requests as never).onApplicationBootstrap();
    await vi.waitFor(() => expect(others.deleteExpired).toHaveBeenCalled());
  });

  /** Never seen running: the scheduler itself says it holds the job, daily at 03:00 Tunis time. */
  it('is registered with the scheduler when the module starts', async () => {
    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        DailyPurge,
        { provide: INVITATION_REPOSITORY_PORT, useValue: { deleteExpired: vi.fn(async () => 0) } },
        { provide: REFRESH_TOKEN_REPOSITORY_PORT, useValue: { deleteExpired: vi.fn(async () => 0) } },
        { provide: FILE_STORE, useValue: files },
        { provide: ACCESS_REQUEST_REPOSITORY_PORT, useValue: requests },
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
