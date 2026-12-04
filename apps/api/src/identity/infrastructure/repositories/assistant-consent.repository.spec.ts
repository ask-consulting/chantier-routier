import { describe, expect, it, vi } from 'vitest';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { AssistantConsentRepository } from './assistant-consent.repository';

describe('AssistantConsentRepository', () => {
  const createdAt = new Date('2026-12-05T09:00:00.000Z');
  const row = (organizationId: string, enabled: boolean, id = 'c') => ({ id, organizationId, enabled, createdAt, byName: 'A' });
  /** Rows of two companies; findFirst honours `where.organizationId` like the database would. */
  const rows = [row('org-b', true, 'c2')];
  const prisma = {
    assistantConsent: {
      findFirst: vi.fn(async ({ where }: { where: { organizationId: string } }) =>
        rows.find((candidate) => candidate.organizationId === where.organizationId) ?? null,
      ),
      findMany: vi.fn(async (_query: { where: { organizationId: string } }) => [row('org-a', true)]),
      create: vi.fn(async () => row('org-a', false, 'c3')),
    },
  };
  const repository = new AssistantConsentRepository(prisma as unknown as IdentityPrismaService);

  it('fails closed: no company named, no consent — and no query', async () => {
    await expect(repository.assistantEnabled('')).resolves.toBe(false);
    expect(prisma.assistantConsent.findFirst).not.toHaveBeenCalled();
  });

  it('never takes another company’s consent: B agreed, A did not', async () => {
    await expect(repository.assistantEnabled('org-b')).resolves.toBe(true);
    await expect(repository.assistantEnabled('org-a')).resolves.toBe(false);
    expect(prisma.assistantConsent.findFirst.mock.calls[1]?.[0]).toEqual({
      where: { organizationId: 'org-a' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('reads the history of one company, newest first, and only ever adds', async () => {
    await expect(repository.history('org-a')).resolves.toEqual([
      { id: 'c', enabled: true, at: createdAt.toISOString(), by: 'A' },
    ]);
    expect(prisma.assistantConsent.findMany.mock.calls[0]?.[0]).toMatchObject({ where: { organizationId: 'org-a' } });
    await expect(
      repository.add({ organizationId: 'org-a', enabled: false, byId: 'u', byName: 'A' }),
    ).resolves.toMatchObject({ id: 'c3', enabled: false });
  });
});
