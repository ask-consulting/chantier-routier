import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { ResourceNotFoundException } from '../../src/app/shared/domain/exceptions/not-found.exception';
import { writeContractItems } from '../../src/app/contract/infrastructure/contract.repository';
import { writeContractAmount, writeContractFacts } from '../../src/app/contract/infrastructure/worksite-contract.repository';
import { harness } from './harness';

/**
 * The schedule's and the sheet's writes in a transaction given (docs/29): the
 * company they are given is the one they write for — another's worksite is
 * unknown to them, through the tenant client or even the plain one.
 */
describe('the contract’s writes in a transaction given, kept apart by company', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aSite() {
    const { organizationId } = await h.company([]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    await h.base.contractSection.create({ data: { organizationId, worksiteId: worksite.id, number: '1', label: 'Terrassements', position: 1 } });
    return { organizationId, worksiteId: worksite.id };
  }

  const LINES = [{ row: 1, number: '1.1', label: 'Déblai', unit: 'm3', contractQuantity: 1, sectionKey: '1' }];
  const SECTIONS = [{ key: '1', number: '1', label: 'Terrassements', row: 1 }];
  const FACTS = {
    label: 'Réfection', tenderNumber: null, lot: null, durationDays: null, orderToStartDate: null, vatPermille: null,
    retentionPermille: null, performanceBondPermille: null, penaltyPerDayDivisor: null, penaltyCapPermille: null, warrantyMonths: null, priceRevision: null,
  };

  it('writes nothing on another company’s worksite, nor reuses its chapters — through either client', async () => {
    const [a, b] = [await aSite(), await aSite()];
    const before = await h.base.contractSection.findMany({ where: { worksiteId: b.worksiteId } });

    // Company A's context, B's worksite: unknown.
    await expect(h.as(a.organizationId, () => h.prisma.$transaction((tx) => writeContractItems(tx, a.organizationId, b.worksiteId, LINES, SECTIONS)))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    // The plain client, which filters nothing: the company named in the writes is enough.
    await expect(h.base.$transaction((tx) => writeContractItems(tx as never, a.organizationId, b.worksiteId, LINES, SECTIONS))).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(await h.base.$transaction((tx) => writeContractFacts(tx as never, a.organizationId, randomUUID(), b.worksiteId, FACTS, undefined))).toEqual({ outcome: 'unknown' });
    expect(await h.base.$transaction((tx) => writeContractAmount(tx as never, a.organizationId, b.worksiteId, 1, new Date().toISOString()))).toEqual({ outcome: 'unknown' });

    expect(await h.base.contractItem.count({ where: { worksiteId: b.worksiteId } })).toBe(0);
    expect(await h.base.contractSection.findMany({ where: { worksiteId: b.worksiteId } })).toEqual(before);
    expect(await h.base.worksiteContract.count({ where: { worksiteId: b.worksiteId } })).toBe(0);

    // Its own: written, its chapter found again, never doubled.
    const own = await h.as(a.organizationId, () => h.prisma.$transaction((tx) => writeContractItems(tx, a.organizationId, a.worksiteId, LINES, SECTIONS)));
    expect(own).toEqual({ created: 1, sections: 0 });
    expect(await h.base.contractSection.count({ where: { worksiteId: a.worksiteId } })).toBe(1);
  });
});
