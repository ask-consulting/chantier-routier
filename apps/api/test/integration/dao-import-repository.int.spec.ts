import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS, Permission, UserRole, type IAccessGrant, type IDaoProposal } from '@chantia/shared';
import { PutDaoProposalCommand, PutDaoProposalHandler } from '../../src/app/dao/application/dao-proposal.handlers';
import type { DaoImportPort } from '../../src/app/dao/domain/dao-import.port';
import type { DaoImportFileRecord } from '../../src/app/dao/domain/dao-import.port';
import { DaoImportRepository } from '../../src/app/dao/infrastructure/dao-import.repository';
import type { FileStore } from '../../src/app/files/domain/file.ports';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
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
    return { id, storageKey: `org/${organizationId}/dao/${draftId}/${id}.pdf`, kind: 'pdf', contentType: 'application/pdf', size, originalName: 'avis.pdf', pages: null, truncated: false };
  };

  async function aDraft() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
    const id = randomUUID();
    const author = accounts[0]!.id;
    const record = await h.as(organizationId, async () => {
      await drafts.begin({ id, organizationId, createdById: author, createdByName: await drafts.authorName(author) });
      await drafts.addFile(id, file(organizationId, id, 100));
      await drafts.addFile(id, file(organizationId, id, 50));
      expect(await drafts.open(id)).toBe(true);
      return (await drafts.find(id, null))!;
    });
    return { organizationId, id, author, other: accounts[1]!.id, record };
  }

  it('takes every reason a draft fails for that shared names, and no other', async () => {
    const a = await aDraft();
    const failWith = (failure: string) => h.base.daoImport.update({ where: { id: a.id }, data: { status: 'failed', failure } });
    for (const failure of Object.values(DAO_IMPORT_FAILURES)) {
      await expect(failWith(failure)).resolves.toMatchObject({ failure });
    }
    await expect(failWith('daoImport.failures.somethingElse')).rejects.toThrow(/ck_dao_imports_failure_key/);
  });

  it('keeps the count and whether it was read in part for a PDF and both Word kinds, and never for a workbook', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const a = { organizationId, id: randomUUID() };
    const kinds = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      doc: 'application/msword',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    } as const;
    const ids = await h.as(a.organizationId, async () => {
      await drafts.begin({ id: a.id, organizationId, createdById: accounts[0]!.id, createdByName: await drafts.authorName(accounts[0]!.id) });
      const added: string[] = [];
      for (const [kind, contentType] of Object.entries(kinds) as [keyof typeof kinds, string][]) {
        const base = file(a.organizationId, a.id);
        const one = { ...base, kind, contentType, storageKey: base.storageKey.replace(/\.pdf$/, `.${kind}`), originalName: `f.${kind}` };
        await drafts.addFile(a.id, one);
        await drafts.countPages(one.id, 3, true);
        added.push(one.id);
      }
      return added;
    });
    const kept = await h.base.daoImportFile.findMany({ where: { id: { in: ids } }, select: { kind: true, pages: true, truncated: true } });
    expect(Object.fromEntries(kept.map(({ kind, pages, truncated }) => [kind, { pages, truncated }]))).toEqual({
      pdf: { pages: 3, truncated: true },
      docx: { pages: 3, truncated: true },
      doc: { pages: 3, truncated: true },
      xlsx: { pages: null, truncated: false },
    });
  });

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

  it('lists a draft without loading its proposal, with the count of its lines', async () => {
    const a = await aDraft();
    await h.base.daoImport.update({ where: { id: a.id }, data: { status: 'ready', proposal: { items: [{}, {}] }, itemCount: 2 } });
    const [listed] = await h.as(a.organizationId, () => drafts.list(null));
    expect(listed).not.toHaveProperty('proposal');
    expect(listed!.itemCount).toBe(2);
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { itemCount: null } })).rejects.toThrow();
  });

  it('counts the bytes of its company’s drafts in the company’s space', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    const files = new FileRepository(h.prisma);
    expect(await h.as(a.organizationId, () => files.spaceUsed())).toEqual({ files: 0, drafts: 150 });
    expect(await h.as(b.organizationId, () => files.spaceUsed())).toEqual({ files: 0, drafts: 150 });
  });

  it('refuses a file under another company’s draft, and a draft failed without its reason', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    await expect(h.base.daoImportFile.create({ data: { ...file(b.organizationId, a.id), daoImportId: a.id, organizationId: b.organizationId } })).rejects.toThrow();
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { status: 'failed' } })).rejects.toThrow();
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { status: 'done' } })).rejects.toThrow();
  });

  it('refuses a draft of one company tied to another company’s worksite', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    const theirs = await h.base.worksite.create({ data: { organizationId: b.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN8', status: 'in_progress' } });
    const ours = await h.base.worksite.create({ data: { organizationId: a.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const validated = (worksiteId: string) =>
      h.base.daoImport.update({ where: { id: a.id }, data: { status: 'ready', worksiteId, validatedById: a.author, validatedAt: new Date() } });
    await expect(validated(theirs.id)).rejects.toThrow();
    await expect(validated(ours.id)).resolves.toMatchObject({ worksiteId: ours.id });
  });

  it('refuses what the draft can never hold', async () => {
    const a = await aDraft();
    const update = (data: object) => h.base.daoImport.update({ where: { id: a.id }, data });
    await expect(update({ status: 'failed', failure: 'the provider said so' })).rejects.toThrow();
    await expect(update({ status: 'failed', failure: 'daoImport.errors.tooLarge' })).rejects.toThrow();
    await expect(update({ attempts: 11 })).rejects.toThrow();
    await expect(update({ promptVersion: 0 })).rejects.toThrow();
    await expect(update({ lot: ' Lot 2' })).rejects.toThrow();
    await expect(update({ status: 'ready', validatedAt: new Date() })).rejects.toThrow();
    await expect(update({ status: 'failed', failure: 'daoImport.failures.costCap', attempts: 10 })).resolves.toMatchObject({ status: 'failed' });

    const write = (change: Partial<DaoImportFileRecord>) =>
      h.base.daoImportFile.create({ data: { ...file(a.organizationId, a.id), ...change, daoImportId: a.id, organizationId: a.organizationId } });
    await expect(write({ storageKey: `${a.organizationId}/${a.id}/${randomUUID()}` })).rejects.toThrow();
    await expect(write({ storageKey: `elsewhere/${randomUUID()}` })).rejects.toThrow();
    const id = randomUUID();
    // Its type, as read: never another extension, never another draft's folder.
    await expect(write({ id, storageKey: `org/${a.organizationId}/dao/${a.id}/${id}.docx` })).rejects.toThrow();
    await expect(write({ id, storageKey: `org/${a.organizationId}/dao/${randomUUID()}/${id}.pdf` })).rejects.toThrow();
    await expect(write({ id, storageKey: `org/${a.organizationId}/dao/${a.id}/${id}.pdf/../x` })).rejects.toThrow();
    // A draft sent before keeps its former key, exact as well — never one made from 2027 on.
    const late = randomUUID();
    await expect(write({ id: late, storageKey: `${a.organizationId}/${a.id}/${late}`, createdAt: new Date('2027-01-01T00:00:00Z') } as Partial<DaoImportFileRecord>)).rejects.toThrow();
    await expect(write({ id, storageKey: `${a.organizationId}/${a.id}/${id}` })).resolves.toMatchObject({ kind: 'pdf' });
    await expect(write({ size: 22 * 1024 * 1024 + 1 })).rejects.toThrow();
    await expect(write({ kind: 'xlsx' })).rejects.toThrow();
    await expect(write({ contentType: 'text/html' })).rejects.toThrow();
    await expect(write({ size: 22 * 1024 * 1024 })).resolves.toMatchObject({ kind: 'pdf' });
  });

  it('opens a draft only while it is being sent and within its time, and takes back only one being sent', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const begun = async () => {
      const id = randomUUID();
      await h.as(organizationId, () => drafts.begin({ id, organizationId, createdById: accounts[0]!.id, createdByName: 'Test' }));
      return id;
    };
    const late = await begun();
    await h.base.daoImport.update({ where: { id: late }, data: { createdAt: new Date(Date.now() - DAO_IMPORT_LIMITS.uploadMaxMs - 1000) } });
    expect(await h.as(organizationId, () => drafts.open(late))).toBe(false);
    expect((await h.base.daoImport.findUniqueOrThrow({ where: { id: late } })).status).toBe('uploading');

    const opened = await begun();
    expect(await h.as(organizationId, () => drafts.open(opened))).toBe(true);
    expect(await h.as(organizationId, () => drafts.open(opened))).toBe(false);
    await h.as(organizationId, () => drafts.remove(opened));
    expect((await h.base.daoImport.findUniqueOrThrow({ where: { id: opened } })).status).toBe('reading');
    await h.as(organizationId, () => drafts.remove(late));
    expect(await h.base.daoImport.findUnique({ where: { id: late } })).toBeNull();
  });

  it('keeps a corrected proposal only on a ready draft not validated, at its version, of its company and its author when asked', async () => {
    const a = await aDraft();
    const proposal = { lots: [], facts: {}, amountExclTax: null, sections: [], items: [], printedTotals: { exclTax: null, vat: null, inclTax: null } };
    const put = (version: number, author: string | null = null) => h.as(a.organizationId, () => drafts.putProposal(a.id, author, version, proposal));
    expect(await put(1)).toBe('notReady');
    await h.base.daoImport.update({ where: { id: a.id }, data: { status: 'ready', proposal, itemCount: 0 } });
    expect(await put(1, a.other)).toBeNull();
    expect(await h.as((await h.company([{ role: UserRole.ADMIN }])).organizationId, () => drafts.putProposal(a.id, null, 1, proposal))).toBeNull();
    expect(await put(1, a.author)).toMatchObject({ version: 2 });
    expect(await put(1)).toBe('stale');
    const worksite = await h.base.worksite.create({ data: { organizationId: a.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    await h.base.daoImport.update({ where: { id: a.id }, data: { worksiteId: worksite.id, validatedById: a.author, validatedAt: new Date() } });
    expect(await put(2)).toBe('alreadyValidated');
    expect((await h.base.daoImport.findUniqueOrThrow({ where: { id: a.id } })).version).toBe(2);
  });

  it('never writes a correction against a version other than the one whose prices it took back: another written in between makes it stale', async () => {
    const a = await aDraft();
    const fileId = a.record.files[0]!.id;
    await h.base.daoImportFile.update({ where: { id: fileId }, data: { pages: 5 } });
    const line = { section: null, number: '1', label: 'Déblai', unit: 'm3', contractQuantity: 10, source: { fileId, page: 1 } };
    const read: IDaoProposal = { lots: [], facts: {}, amountExclTax: null, sections: [], items: [{ ...line, unitPrice: 500 }], printedTotals: { exclTax: null, vat: null, inclTax: null } };
    await h.base.daoImport.update({ where: { id: a.id }, data: { status: 'ready', proposal: read as object, itemCount: 1 } });
    // Another correction, with budget:read, lands between this one's read and its write: the price becomes 700.
    const between: DaoImportPort = Object.assign(Object.create(drafts) as DaoImportPort, {
      find: async (id: string, author: string | null) => {
        const found = await drafts.find(id, author);
        expect(await drafts.putProposal(id, null, 1, { ...read, items: [{ ...line, unitPrice: 700 }] })).toMatchObject({ version: 2 });
        return found;
      },
    });
    const noBudget: IAccessGrant = { accesses: [{ allWorksites: true, worksiteIds: [], permissions: [Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE] }] };
    const caller = { id: a.author, organizationId: a.organizationId, grant: noBudget };
    // Sent as if it had read version 2: the price it would take back is version 1's.
    const sent = { version: 2, facts: {}, sections: [], items: [{ ...line, label: 'Déblai (corrigé)', unitPrice: null }] };
    await expect(h.as(a.organizationId, () => new PutDaoProposalHandler(between, { levelWith: async () => 'ok' } as unknown as FileStore).execute(new PutDaoProposalCommand(caller, a.id, sent)))).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: 'version', code: 'form.errors.stale' })],
    });
    const row = await h.base.daoImport.findUniqueOrThrow({ where: { id: a.id } });
    expect([row.version, (row.proposal as unknown as IDaoProposal).items[0]!.unitPrice]).toEqual([2, 700]);
  });

  it('takes a version from 1, and a key with its digest only on a validated draft, the key once in a company', async () => {
    const [a, b] = [await aDraft(), await aDraft()];
    const key = randomUUID();
    const digest = 'a'.repeat(64);
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { version: 0 } })).rejects.toThrow(/ck_dao_imports_version/);
    await expect(h.base.daoImport.update({ where: { id: a.id }, data: { validateRequestId: key, validateDigest: digest } })).rejects.toThrow(/ck_dao_imports_validate_key/);
    const validate = async (draft: typeof a, digestOf = digest) => {
      const worksite = await h.base.worksite.create({ data: { organizationId: draft.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
      await h.base.daoImport.update({ where: { id: draft.id }, data: { status: 'ready' } });
      return h.base.daoImport.update({ where: { id: draft.id }, data: { worksiteId: worksite.id, validatedById: draft.author, validatedAt: new Date(), validateRequestId: key, validateDigest: digestOf } });
    };
    await expect(validate(a, 'not hex')).rejects.toThrow(/ck_dao_imports_validate_digest/);
    await expect(validate(a)).resolves.toMatchObject({ validateRequestId: key });
    // Another company's key never meets this one.
    await expect(validate(b)).resolves.toMatchObject({ validateRequestId: key });
    // In one company, a key validates one draft only.
    const second = randomUUID();
    await h.as(a.organizationId, () => drafts.begin({ id: second, organizationId: a.organizationId, createdById: a.author, createdByName: 'Amel Test' }));
    await expect(validate({ ...a, id: second })).rejects.toThrow(/Unique constraint failed/);
  });

  it('takes a draft’s files with it when it goes', async () => {
    const a = await aDraft();
    await h.base.daoImport.delete({ where: { id: a.id } });
    expect(await h.base.daoImportFile.count({ where: { daoImportId: a.id } })).toBe(0);
  });
});
