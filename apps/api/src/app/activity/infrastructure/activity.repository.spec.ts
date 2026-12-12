import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { ActivityRepository } from './activity.repository';

describe('the day the feed started', () => {
  afterEach(() => vi.useRealTimers());
  const since = (row: { startedOn: Date } | null) =>
    new ActivityRepository({ activityTracking: { findUnique: vi.fn(async () => row) } } as unknown as TenantPrismaClient).trackedSince();

  it('is the one written; with none, the day it is in Tunis', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-04T23:30:00.000Z') });
    await expect(since({ startedOn: new Date('2026-11-20T00:00:00Z') })).resolves.toBe('2026-11-20');
    await expect(since(null)).resolves.toBe('2026-12-05');
  });
});
