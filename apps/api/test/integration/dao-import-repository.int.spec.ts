import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import type { DaoImportFileRecord } from '../../src/app/dao/domain/dao-import.port';
import { DaoImportRepository } from '../../src/app/dao/infrastructure/dao-import.repository';
import { harness } from './harness';

/**
 * The drafts of a tender file (docs/29) in Postgres, through the tenant
 * filter: a draft and its files stay their company's, whatever is asked.
 */
describe('the drafts of a tender file, in Postgres', () => {
  const h = harness();
  const drafts = new DaoImportRepository(h.prisma);

  afterAll(async () => {
    await h.base.$disconnect();
  });

  const file = (organizationId: string, draftId: string, size = 100): DaoImportFileRecord => {
    const id = randomUUID();
    return { id, storageKey: `${organizationId}/${draftId}/${id}`, kind: 'pdf', contentType: 'application/pdf', size, originalName: 'avis.pdf', pages: null };
  };

  async function aDraft() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
    const id = randomUUID();
    const author = accounts[0]!.id;
    const record = await h.as(organizationId, async () =>
      drafts.create({ id, organizationId, createdById: author, createdByName: await drafts.authorName(author) }, [file(organizationId, id, 100), file(organizationId, id, 50)]),
    );
    return { organizationId, id, author, other: accounts[1]!.id, record };
  }

  it('keeps a draft reading, its files of its own company, its author’s name', async () => {
    const a = await aDraft();
    expect(a.record).toMatchObject({ id: a.id, status: 'reading', failure: null, attempts: 0, createdByName: 'Test 0', proposal: null });
    const rows = await h.base.daoImportFile.findMany({ where: { daoImportId: a.id } });
    expect(rows.map(({ organizationId }) => organizationId)).toEqual([a.organizationId, a.organizationId]);
  });

  it('finds and lists a draft for its company only, and its author’s only when asked', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    expect(await h.as(b.organizationId, () => drafts.find(a.id, null))).toBeNull();
    expect((await h.as(b.organizationId, () => drafts.list(null))).map(({ id }) => id)).toEqual([b.id]);
    expect(await h.as(a.organizationId, () => drafts.find(a.id, a.other))).toBeNull();
    expect((await h.as(a.organizationId, () => drafts.list(a.other))).map(({ id }) => id)).toEqual([]);
    expect((await h.as(a.organizationId, () => drafts.list(a.author))).map(({ id }) => id)).toEqual([a.id]);
  });

  it('counts the bytes of its company’s drafts not validated', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    expect(await h.as(a.organizationId, () => drafts.draftBytes())).toBe(150);
    expect(await h.as(b.organizationId, () => drafts.draftBytes())).toBe(150);
  });

  it('refuses a file under another company’s draft, and a draft failed without its reason', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    await expect(h.base.daoImportFile.create({ data: { ...file(b.organizationId, a.id), daoImportId: a.id, organizationId: b.organizationId } })).rejects.toThrow();
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { status: 'failed' } })).rejects.toThrow();
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { status: 'done' } })).rejects.toThrow();
  });

  it('takes a draft’s files with it when it goes', async () => {
    const a = await aDraft();
    await h.base.daoImport.delete({ where: { id: a.id } });
    expect(await h.base.daoImportFile.count({ where: { daoImportId: a.id } })).toBe(0);
  });
});
