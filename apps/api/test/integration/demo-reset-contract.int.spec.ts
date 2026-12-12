import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DEMO_ORGANIZATION_ID } from '@chantia/shared';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { harness } from './harness';

/**
 * The demo reset with what a contract import or a tender file's validation
 * leaves on a worksite: its chapters, its market sheet and its sources, and
 * the draft that made it, which holds it (restrict).
 */
describe('the demo reset, with a worksite made from a tender file', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  it('deletes the draft, the chapters and the market sheet before the worksite — and no other company’s', async () => {
    const seed = async (organizationId: string) => {
      const worksite = await h.base.worksite.create({ data: { organizationId, code: `DAO-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
      const section = await h.base.contractSection.create({ data: { organizationId, worksiteId: worksite.id, number: '1', label: 'Terrassements', position: 1 } });
      await h.base.contractItem.create({
        data: { organizationId, worksiteId: worksite.id, sectionId: section.id, number: '1.1', label: 'Déblai', unit: 'm3', unitPrice: 1n, contractQuantity: 10, position: 1 },
      });
      const file = await h.base.storedFile.create({
        data: { organizationId, worksiteId: worksite.id, storageKey: `k-${randomUUID()}`, kind: 'dao_document', contentType: 'application/pdf', size: 1, originalName: 'cps.pdf', uploadedById: randomUUID() },
      });
      await h.base.worksiteContract.create({ data: { organizationId, worksiteId: worksite.id, label: 'Réfection', updatedById: randomUUID() } });
      await h.base.worksiteContractSource.create({ data: { organizationId, worksiteId: worksite.id, field: 'label', fileId: file.id, page: 1 } });
      const draft = await h.base.daoImport.create({
        data: { organizationId, createdByName: 'Démo', status: 'ready', worksiteId: worksite.id, validatedById: randomUUID(), validatedAt: new Date() },
      });
      return { worksite, draft };
    };
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
    await seed(DEMO_ORGANIZATION_ID);
    const { organizationId: other } = await h.company([]);
    const kept = await seed(other);

    await reset(h.base);

    for (const count of [
      h.base.daoImport.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      h.base.contractSection.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      h.base.worksiteContract.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      h.base.worksite.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
    ]) {
      expect(await count).toBe(0);
    }
    expect(await h.base.daoImport.findUnique({ where: { id: kept.draft.id } })).not.toBeNull();
    expect(await h.base.worksiteContract.count({ where: { worksiteId: kept.worksite.id } })).toBe(1);
  });

  it('deletes an expense that pays a machine before the machine', async () => {
    const organizationId = DEMO_ORGANIZATION_ID;
    await h.base.organization.upsert({ where: { id: organizationId }, create: { id: organizationId, name: 'Démo' }, update: {} });
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `ENG-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const type = await h.base.equipmentType.findFirstOrThrow();
    const machine = await h.base.equipment.create({
      data: { organizationId, typeId: type.id, designation: 'Niveleuse', acquisitionMethod: 'cash_purchase', acquisitionDate: new Date('2026-01-01T00:00:00Z') },
    });
    await h.base.expense.create({
      data: { organizationId, worksiteId: worksite.id, type: 'fuel', amount: 1n, date: new Date('2026-12-05T00:00:00Z'), paidFrom: 'company', equipmentId: machine.id },
    });
    await reset(h.base);
    expect(await h.base.equipment.count({ where: { organizationId } })).toBe(0);
  });
});
