import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { SupplierRepository } from '../../src/app/supplier/infrastructure/repositories/supplier.repository';
import { WorksiteRepository } from '../../src/app/worksite/infrastructure/repositories/worksite.repository';
import { harness } from './harness';

/** « Voir plus » reads a list page by page: rows alike on the sorted field are each read once, even as the table moves between two pages. */
describe('a list read page by page', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());
  const LIMIT = 10;
  const COUNT = 35;

  async function everyPage(read: (page: number) => Promise<{ items: { id?: string }[] }>, touch: (ids: string[]) => Promise<unknown>): Promise<string[]> {
    const seen: string[] = [];
    for (let page = 1; page <= 4; page += 1) {
      const ids = (await read(page)).items.map((item) => item.id!);
      seen.push(...ids);
      // Written again, these rows change places in the table, not in the list.
      await touch(ids);
    }
    return seen;
  }

  it('gives suppliers of the same name once each', async () => {
    const { organizationId } = await h.company([]);
    await h.base.supplier.createMany({ data: Array.from({ length: COUNT }, () => ({ id: randomUUID(), organizationId, name: 'Comptoir du bâtiment' })) });
    const suppliers = new SupplierRepository(h.prisma);
    const seen = await everyPage(
      (page) => h.as(organizationId, () => suppliers.search({ page, limit: LIMIT })),
      (ids) => h.base.supplier.updateMany({ where: { id: { in: ids } }, data: { updatedAt: new Date() } }),
    );
    expect(seen).toHaveLength(COUNT);
    expect(new Set(seen).size).toBe(COUNT);
    expect(seen).toEqual([...seen].sort());
  });

  it('gives worksites sorted by client once each, all of them one client’s', async () => {
    const { organizationId } = await h.company([]);
    const client = await h.base.client.create({ data: { organizationId, type: 'legal_entity', legalName: 'STEG', displayName: 'STEG' } });
    await h.base.worksite.createMany({
      data: Array.from({ length: COUNT }, (_, index) => ({ id: randomUUID(), organizationId, code: `RN-${index}`, name: 'RN7', status: 'in_progress' as const, clientId: client.id })),
    });
    const worksites = new WorksiteRepository(h.prisma);
    const seen = await everyPage(
      (page) => h.as(organizationId, () => worksites.search({ page, limit: LIMIT, sort: { field: 'client', order: 'asc' } })),
      (ids) => h.base.worksite.updateMany({ where: { id: { in: ids } }, data: { updatedAt: new Date() } }),
    );
    expect(seen).toHaveLength(COUNT);
    expect(new Set(seen).size).toBe(COUNT);
    expect(seen).toEqual([...seen].sort());
  });
});
