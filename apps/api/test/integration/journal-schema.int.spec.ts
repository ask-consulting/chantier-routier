import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DEMO_ORGANIZATION_ID, UserRole } from '@chantia/shared';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { harness } from './harness';

/**
 * The journal's tables (docs/19), on the real database: what the constraints
 * themselves hold, whatever the code above them does.
 */
describe('the journal tables', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aWorksite() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const worksite = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const author = accounts[0]!.id;
    const day = (date = '2026-12-05') => h.base.journalDay.create({ data: { organizationId, worksiteId: worksite.id, date: new Date(`${date}T00:00:00Z`) } });
    const entry = (dayId: string, extra: { clientId?: string; correctsEntryId?: string } = {}) =>
      h.base.journalEntry.create({
        data: { organizationId, worksiteId: worksite.id, dayId, kind: 'work_done', text: 'Couche de base posée', authorId: author, authorLabel: 'Test 0', notedAt: new Date(), ...extra },
      });
    const photo = () =>
      h.base.storedFile.create({
        data: { organizationId, worksiteId: worksite.id, storageKey: `${organizationId}/${worksite.id}/${randomUUID()}`, kind: 'journal_photo', contentType: 'image/jpeg', size: 1000, originalName: 'p.jpg', uploadedById: author },
      });
    return { organizationId, worksite, day, entry, photo };
  }

  it('holds one page per worksite and day', async () => {
    const w = await aWorksite();
    await w.day('2026-12-05');
    await expect(w.day('2026-12-05')).rejects.toMatchObject({ code: 'P2002' });
    await expect(w.day('2026-12-04')).resolves.toBeDefined();
  });

  it('records a note’s key once in its company', async () => {
    const w = await aWorksite();
    const day = await w.day();
    const key = randomUUID();
    await w.entry(day.id, { clientId: key });
    await expect(w.entry(day.id, { clientId: key })).rejects.toMatchObject({ code: 'P2002' });
    // Notes without a key: as many as one likes.
    await w.entry(day.id);
    await w.entry(day.id);
  });

  it('gives a photo’s file to one note only, and keeps a file a note holds', async () => {
    const w = await aWorksite();
    const day = await w.day();
    const [first, second] = [await w.entry(day.id), await w.entry(day.id)];
    const file = await w.photo();
    await h.base.journalEntryPhoto.create({ data: { organizationId: w.organizationId, entryId: first.id, fileId: file.id, position: 0 } });
    await expect(
      h.base.journalEntryPhoto.create({ data: { organizationId: w.organizationId, entryId: second.id, fileId: file.id, position: 0 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(h.base.storedFile.delete({ where: { id: file.id } })).rejects.toMatchObject({ code: 'P2003' });
  });

  it('keeps a note on its day’s worksite: another worksite’s day is refused by the database itself', async () => {
    const one = await aWorksite();
    const other = await aWorksite();
    const day = await one.day();
    await expect(
      h.base.journalEntry.create({
        data: { organizationId: other.organizationId, worksiteId: other.worksite.id, dayId: day.id, kind: 'note', text: 'x', authorId: randomUUID(), authorLabel: 'x', notedAt: new Date() },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('keeps a note another one corrects', async () => {
    const w = await aWorksite();
    const day = await w.day();
    const corrected = await w.entry(day.id);
    await w.entry(day.id, { correctsEntryId: corrected.id });
    await expect(h.base.journalEntry.delete({ where: { id: corrected.id } })).rejects.toMatchObject({ code: 'P2003' });
  });

  it('goes with the demo when it is reset — a note’s photo and its correction, and a receipt, included', async () => {
    const organizationId = DEMO_ORGANIZATION_ID;
    await h.base.organization.upsert({ where: { id: organizationId }, create: { id: organizationId, name: 'Démo' }, update: {} });
    const worksite = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const author = randomUUID();
    const file = (kind: string) =>
      h.base.storedFile.create({
        data: { organizationId, worksiteId: worksite.id, storageKey: `${organizationId}/${worksite.id}/${randomUUID()}`, kind, contentType: 'image/jpeg', size: 1000, originalName: 'p.jpg', uploadedById: author },
      });
    const day = await h.base.journalDay.create({ data: { organizationId, worksiteId: worksite.id, date: new Date('2026-12-05T00:00:00Z') } });
    const note = (correctsEntryId?: string) =>
      h.base.journalEntry.create({
        data: { organizationId, worksiteId: worksite.id, dayId: day.id, kind: 'note', text: 'Essai', authorId: author, authorLabel: 'Démo', notedAt: new Date(), correctsEntryId },
      });
    const corrected = await note();
    const correction = await note(corrected.id);
    const photo = await file('journal_photo');
    await h.base.journalEntryPhoto.create({ data: { organizationId, entryId: correction.id, fileId: photo.id, position: 0 } });
    // A receipt, taken by its expense, as someone trying the demo leaves it.
    const receipt = await file('expense_receipt');
    await h.base.expense.create({
      data: { organizationId, worksiteId: worksite.id, amount: 12_500n, date: new Date('2026-12-05T00:00:00Z'), paidFrom: 'worksite_cash', receiptFileId: receipt.id },
    });

    await reset(h.base);

    expect(await h.base.worksite.count({ where: { organizationId } })).toBe(0);
    expect(await h.base.journalEntry.count({ where: { organizationId } })).toBe(0);
    expect(await h.base.storedFile.count({ where: { organizationId } })).toBe(0);
    expect(await h.base.expense.count({ where: { organizationId } })).toBe(0);
  });
});
