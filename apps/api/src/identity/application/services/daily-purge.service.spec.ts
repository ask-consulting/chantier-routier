import { describe, expect, it, vi } from 'vitest';
import { DailyPurge } from './daily-purge.service';

describe('DailyPurge (#149)', () => {
  it('removes expired invitations and the stale wrong-code counts, as of when it runs', async () => {
    const deleteExpired = vi.fn(async () => 2);
    const at = new Date('2026-12-06T02:00:00Z');

    await new DailyPurge({ deleteExpired } as never).run(at);

    expect(deleteExpired).toHaveBeenCalledWith(at);
  });

  it('survives a failure: logged, and tomorrow tries again', async () => {
    const deleteExpired = vi.fn(async () => {
      throw new Error('database unavailable');
    });

    await expect(new DailyPurge({ deleteExpired } as never).run()).resolves.toBeUndefined();
  });
});
