import { describe, expect, it, vi } from 'vitest';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { AssistantConsentRepository } from './assistant-consent.repository';

describe('AssistantConsentRepository', () => {
  const at = new Date('2026-12-05T09:00:00.000Z');
  const prisma = { assistantConsent: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() } };
  const repository = new AssistantConsentRepository(prisma as unknown as IdentityPrismaService);

  it('reads the latest consent and the history, and only ever adds', async () => {
    prisma.assistantConsent.findFirst.mockResolvedValueOnce({ enabled: true, at, byName: 'A' }).mockResolvedValueOnce(null);
    prisma.assistantConsent.findMany.mockResolvedValue([{ enabled: true, at, byName: 'A' }]);
    prisma.assistantConsent.create.mockResolvedValue({ enabled: false, at, byName: 'B' });

    await expect(repository.assistantEnabled()).resolves.toBe(true);
    await expect(repository.assistantEnabled()).resolves.toBe(false);
    await expect(repository.history()).resolves.toEqual([{ enabled: true, at: at.toISOString(), by: 'A' }]);
    await expect(
      repository.add({ organizationId: 'org-a', enabled: false, byId: 'u', byName: 'B' }),
    ).resolves.toEqual({ enabled: false, at: at.toISOString(), by: 'B' });
    expect(prisma.assistantConsent.findFirst.mock.calls[0]?.[0]).toEqual({ orderBy: { at: 'desc' } });
  });
});
