import { describe, expect, it, vi } from 'vitest';
import { type IAccessGrant, type IDaoProposal, Permission } from '@chantia/shared';
import { DaoExportNotReadyException } from '../domain/dao-export.exceptions';
import type { DaoImportPort, DaoImportRecord } from '../domain/dao-import.port';
import { ExportDaoImportHandler, ExportDaoImportQuery } from './dao-export.handlers';

const proposal: IDaoProposal = { lots: [], facts: {}, sections: [], items: [{ section: null, number: '1', label: 'Bordure', unit: 'ml', contractQuantity: 2, unitPrice: 500, source: null }] };
const draft = { id: 'd1', status: 'ready', proposal, files: [], lot: null, worksiteId: null } as unknown as DaoImportRecord;
const everywhere = (permissions: Permission[]): IAccessGrant => ({ accesses: [{ permissions, allWorksites: true, worksiteIds: [] }] }) as IAccessGrant;
const caller = (permissions: Permission[]) => ({ id: 'u1', organizationId: 'o1', grant: everywhere(permissions) });
const run = (found: DaoImportRecord | null, permissions: Permission[], format: 'bordereau.csv' | 'resume.json' = 'bordereau.csv') => {
  const drafts = { find: vi.fn(async () => found) } as unknown as DaoImportPort & { find: ReturnType<typeof vi.fn> };
  return { drafts, result: new ExportDaoImportHandler(drafts).execute(new ExportDaoImportQuery(caller(permissions), 'd1', format)) };
};

describe('a draft’s export', () => {
  it('is reached as the draft is read: all drafts with contract:manage everywhere, else one’s own', async () => {
    const all = run(draft, [Permission.CONTRACT_MANAGE]);
    await all.result;
    expect(all.drafts.find).toHaveBeenCalledWith('d1', null);
    const own = run(draft, []);
    await own.result;
    expect(own.drafts.find).toHaveBeenCalledWith('d1', 'u1');
  });

  it('is 404 out of reach, 409 before the reading ends', async () => {
    await expect(run(null, [Permission.CONTRACT_MANAGE]).result).rejects.toMatchObject({ kind: 'not-found' });
    for (const status of ['reading', 'failed']) {
      await expect(run({ ...draft, status, proposal: null } as unknown as DaoImportRecord, [Permission.CONTRACT_MANAGE]).result).rejects.toBeInstanceOf(DaoExportNotReadyException);
    }
    // A reading again that failed keeps the earlier proposal: by its status, not exported.
    await expect(run({ ...draft, status: 'failed' } as unknown as DaoImportRecord, [Permission.CONTRACT_MANAGE]).result).rejects.toBeInstanceOf(DaoExportNotReadyException);
  });

  it('has prices with budget:read everywhere only', async () => {
    expect((await run(draft, [Permission.CONTRACT_MANAGE]).result).body.split('\r\n')[0]).toBe('\uFEFFchapitre;numero;designation;unite;quantite');
    const priced = await run(draft, [Permission.CONTRACT_MANAGE, Permission.BUDGET_READ]).result;
    expect(priced).toMatchObject({ contentType: 'text/csv; charset=utf-8', fileName: 'bordereau-d1.csv' });
    expect(priced.body).toContain('prix_unitaire;montant');
    const resume = await run(draft, [Permission.CONTRACT_MANAGE], 'resume.json').result;
    expect(resume.contentType).toBe('application/json; charset=utf-8');
    expect(JSON.parse(resume.body)).toMatchObject({ format: 'chantia.dao-resume', withPrices: false });
  });
});
