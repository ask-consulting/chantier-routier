import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { FileStoreService } from '../../src/app/files/application/file-store.service';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { harness } from './harness';

const DAY = 86_400_000;

/**
 * The daily purge of files sent and never claimed, on the real database: the
 * real query, the claim checked in the delete itself, every company at once —
 * the purge runs outside any request. Only the bytes are a stand-in, which
 * records what it is asked to delete.
 */
describe('the files sent and never claimed', () => {
  const h = harness();
  const rows = new FileRepository(h.prisma);
  const deleted: string[] = [];
  const blobs = {
    available: true,
    put: async () => undefined,
    signedUrl: async () => '',
    get: async () => null,
    delete: async (key: string) => void deleted.push(key),
  };
  const storage = { getOrThrow: () => ({ urlTtlSeconds: 600 }) } as unknown as ConfigService;
  const service = new FileStoreService(blobs, rows, storage);

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const worksite = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const file = (daysAgo: number, kind = 'expense_receipt') =>
      h.base.storedFile.create({
        data: {
          organizationId,
          worksiteId: worksite.id,
          storageKey: `${organizationId}/${worksite.id}/${randomUUID()}`,
          kind,
          contentType: 'image/jpeg',
          size: 1000,
          originalName: 'ticket.jpg',
          uploadedById: accounts[0]!.id,
          createdAt: new Date(Date.now() - daysAgo * DAY),
        },
      });
    const claim = (fileId: string) =>
      h.base.expense.create({
        data: { organizationId, worksiteId: worksite.id, amount: 12_500n, date: new Date('2026-11-20T00:00:00Z'), paidFrom: 'worksite_cash', receiptFileId: fileId },
      });
    return { file, claim };
  }

  const exists = async (id: string) => (await h.base.storedFile.count({ where: { id } })) === 1;

  it('removes, across every company, the receipts no expense claimed for seven days — rows and bytes; nothing else', async () => {
    const one = await aCompany();
    const other = await aCompany();
    const stale = await one.file(8);
    const staleElsewhere = await other.file(30);
    const young = await one.file(6);
    const claimed = await one.file(20);
    await one.claim(claimed.id);
    // Not a kind a business row claims: a plan stands on its own.
    const plan = await one.file(90, 'plan');

    // What the search finds: the stale ones, never the young, the claimed, the plan.
    const found = (await rows.findUnclaimed('expense_receipt', new Date(Date.now() - 7 * DAY), 10_000)).map((file) => file.id);
    expect(found).toEqual(expect.arrayContaining([stale.id, staleElsewhere.id]));
    expect(found).not.toContain(young.id);
    expect(found).not.toContain(claimed.id);
    expect(found).not.toContain(plan.id);
    // And the delete alone, asked for what it must keep: kept.
    await expect(rows.deleteIfUnclaimed(claimed.id, 'expense_receipt')).resolves.toBe(false);
    await expect(rows.deleteIfUnclaimed(plan.id, 'expense_receipt')).resolves.toBe(false);

    // As the cron runs it: outside any request, no company named.
    const removed = await service.purgeUnclaimed();

    expect(removed).toBeGreaterThanOrEqual(2);
    expect(await exists(stale.id)).toBe(false);
    expect(await exists(staleElsewhere.id)).toBe(false);
    expect(deleted).toEqual(expect.arrayContaining([stale.storageKey, staleElsewhere.storageKey]));
    for (const kept of [young, claimed, plan]) {
      expect(await exists(kept.id)).toBe(true);
      expect(deleted).not.toContain(kept.storageKey);
    }
  });

  it('keeps a receipt claimed after it was found: the claim is checked in the delete itself', async () => {
    const one = await aCompany();
    const late = await one.file(10);
    const found = await rows.findUnclaimed('expense_receipt', new Date(Date.now() - 7 * DAY), 10_000);
    expect(found.map((file) => file.id)).toContain(late.id);

    // The expense arrives between the search and the delete.
    await one.claim(late.id);

    await expect(rows.deleteIfUnclaimed(late.id, 'expense_receipt')).resolves.toBe(false);
    expect(await exists(late.id)).toBe(true);
  });
});
