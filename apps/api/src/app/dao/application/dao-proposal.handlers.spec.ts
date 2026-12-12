import { describe, expect, it } from 'vitest';
import { baseGrant, Permission, UserRole, type IAccessGrant, type IDaoProposal, type IPutDaoProposal } from '@chantia/shared';
import type { FileStore } from '../../files/domain/file.ports';
import type { DaoImportPort, DaoImportRecord } from '../domain/dao-import.port';
import { PutDaoProposalCommand, PutDaoProposalHandler } from './dao-proposal.handlers';

const ORG = 'org-1';
const FILE = 'f-1';
const ADMIN = { id: 'u-admin', organizationId: ORG, grant: baseGrant(UserRole.ADMIN, 'all') };
/** Makes worksites everywhere, without budget:read. */
const MAKER: IAccessGrant = { accesses: [{ allWorksites: true, worksiteIds: [], permissions: [Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE] }] };

const READ: IDaoProposal = {
  lots: ['Lot 1'],
  facts: {},
  amountExclTax: { value: 5_000, source: null },
  sections: [{ number: '1', label: 'Terrassements', source: { fileId: FILE, page: 2 } }],
  items: [{ section: '1', number: '1.1', label: 'Déblai', unit: 'm3', contractQuantity: 10, unitPrice: 500, source: { fileId: FILE, page: 2 } }],
  printedTotals: { exclTax: { value: 5_000, source: null }, vat: null, inclTax: null },
};

function aDraft(over: Partial<DaoImportRecord> = {}): DaoImportRecord {
  return {
    id: 'd-1',
    createdById: 'u-admin',
    createdByName: 'Amel Test',
    status: 'ready',
    failure: null,
    attempts: 1,
    lot: null,
    proposal: READ,
    itemCount: 1,
    worksiteId: null,
    validatedAt: null,
    validateRequestId: null,
    validateDigest: null,
    version: 3,
    createdAt: new Date('2026-12-10T09:00:00Z'),
    files: [{ id: FILE, storageKey: 'k', kind: 'pdf', contentType: 'application/pdf', size: 1, originalName: 'avis.pdf', pages: 20, truncated: false }],
    ...over,
  };
}

/** The port in memory: what was written, and the answer a write gives. */
function port(record: DaoImportRecord | null, written: Awaited<ReturnType<DaoImportPort['putProposal']>> = null) {
  const puts: { version: number; proposal: IDaoProposal }[] = [];
  const drafts = {
    find: async () => record,
    putProposal: async (_id: string, _author: string | null, version: number, proposal: IDaoProposal) => {
      puts.push({ version, proposal });
      return written ?? (record ? { ...record, proposal, version: version + 1 } : null);
    },
  } as unknown as DaoImportPort;
  return { drafts, puts };
}

const body = (over: Partial<IPutDaoProposal> = {}): IPutDaoProposal => ({
  version: 3,
  facts: READ.facts,
  amountExclTax: READ.amountExclTax,
  sections: READ.sections,
  items: READ.items,
  ...over,
});

const run = (drafts: DaoImportPort, sent: IPutDaoProposal, caller = ADMIN) => new PutDaoProposalHandler(drafts, { levelWith: async () => 'low' } as unknown as FileStore).execute(new PutDaoProposalCommand(caller, 'd-1', sent));

describe('a tender’s proposal corrected (docs/29, PR 6a)', () => {
  it('keeps the correction checked again, the reading’s lots and totals, and answers its version raised', async () => {
    const { drafts, puts } = port(aDraft());
    const answer = await run(drafts, body({ items: [{ ...READ.items[0]!, label: '  Déblai en terrain ordinaire  ', unitPrice: 600 }] }));
    expect(puts).toEqual([{ version: 3, proposal: expect.objectContaining({ lots: ['Lot 1'], printedTotals: READ.printedTotals }) }]);
    expect(puts[0]!.proposal.items[0]).toMatchObject({ label: 'Déblai en terrain ordinaire', unitPrice: 600 });
    expect(answer.version).toBe(4);
  });

  it('keeps the amounts read for whoever corrects without budget:read, and shows them none', async () => {
    const { drafts, puts } = port(aDraft());
    const answer = await run(drafts, body({ amountExclTax: { value: 1, source: null }, items: [{ ...READ.items[0]!, unitPrice: 1 }] }), { ...ADMIN, grant: MAKER });
    expect([puts[0]!.proposal.amountExclTax, puts[0]!.proposal.items[0]!.unitPrice]).toEqual([READ.amountExclTax, 500]);
    expect(JSON.stringify(answer)).not.toContain('5000');
  });

  it('takes an amount left out as none, for whoever may see it', async () => {
    const { drafts, puts } = port(aDraft());
    const { amountExclTax: _gone, ...sent } = body();
    await run(drafts, { ...sent, items: [{ ...READ.items[0]!, unitPrice: undefined as unknown as null }] });
    expect([puts[0]!.proposal.amountExclTax, puts[0]!.proposal.items[0]!.unitPrice]).toEqual([null, null]);
  });

  it('refuses whoever may not make a worksite, an unknown draft, and one that takes no correction — before anything is written', async () => {
    const one = port(aDraft());
    await expect(run(one.drafts, body(), { ...ADMIN, grant: baseGrant(UserRole.SITE_MANAGER, ['ws-1']) })).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(run(port(null).drafts, body())).rejects.toMatchObject({ kind: 'not-found' });
    const code = async (record: DaoImportRecord, sent = body()) => {
      const { drafts, puts } = port(record);
      const error = await run(drafts, sent).catch((caught: { fieldErrors?: { code: string; field: string }[] }) => caught.fieldErrors?.[0]);
      expect(puts).toEqual([]);
      return error;
    };
    expect(await code(aDraft({ status: 'reading', proposal: null }))).toMatchObject({ code: 'daoImport.errors.notReady' });
    expect(await code(aDraft({ status: 'ready', worksiteId: 'ws-1' }))).toMatchObject({ code: 'daoImport.errors.alreadyValidated' });
    expect(await code(aDraft(), body({ version: 4 }))).toMatchObject({ field: 'version', code: 'form.errors.stale' });
    expect(await code(aDraft(), body({ sections: [] }))).toMatchObject({ field: 'sections', code: 'daoImport.errors.linesChanged' });
    expect(await code(aDraft(), body({ items: [] }))).toMatchObject({ field: 'items', code: 'daoImport.errors.linesChanged' });
    expect(await code(aDraft(), body({ items: [{ ...READ.items[0]!, unit: '' }] }))).toMatchObject({ field: 'items.0.unit', code: 'form.errors.invalid' });
    expect(one.puts).toEqual([]);
  });

  it('says why a write found the draft changed: validated, no longer ready, another version — or gone', async () => {
    const said = async (written: Awaited<ReturnType<DaoImportPort['putProposal']>>) =>
      run({ ...port(aDraft()).drafts, putProposal: async () => written } as DaoImportPort, body()).catch((caught: { fieldErrors?: { code: string; field: string }[]; kind?: string }) => caught.fieldErrors?.[0] ?? caught.kind);
    expect(await said('alreadyValidated')).toMatchObject({ code: 'daoImport.errors.alreadyValidated' });
    expect(await said('notReady')).toMatchObject({ code: 'daoImport.errors.notReady' });
    expect(await said('stale')).toMatchObject({ field: 'version', code: 'form.errors.stale' });
    expect(await said(null)).toBe('not-found');
  });
});
