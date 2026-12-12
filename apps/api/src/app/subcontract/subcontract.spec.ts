import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Permission, SUBCONTRACT_ERRORS, SUBCONTRACT_FIELDS_WITHOUT_BUDGET, SUBCONTRACT_REASON_MAX, type IAccessGrant } from '@chantia/shared';
import type { AccountNames } from '@shared/accounts/account-names.port';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  CreateSubcontractStatementCommand,
  CreateSubcontractStatementHandler,
  GetSubcontractStatementsHandler,
  GetSubcontractStatementsQuery,
  CreateSubcontractCommand,
  CreateSubcontractHandler,
  DeleteSubcontractCommand,
  DeleteSubcontractHandler,
  GetSubcontractAmendmentsHandler,
  GetSubcontractAmendmentsQuery,
  GetSubcontractsHandler,
  GetSubcontractsQuery,
  type SubcontractCaller,
  UpdateSubcontractCommand,
  UpdateSubcontractHandler,
} from './application/subcontract.handlers';
import { contractDigest } from './domain/subcontract-digest';
import { SubcontractRefusedException } from './domain/subcontract.exceptions';
import type { SubcontractKey, SubcontractPort, SubcontractRow, SubcontractStatementKey } from './domain/subcontract.port';

const SITE = 'ws-1';
const grant = (permissions: Permission[], worksiteIds = [SITE]): IAccessGrant => ({ accesses: [{ permissions, allWorksites: false, worksiteIds }] }) as unknown as IAccessGrant;
const BUYER: SubcontractCaller = { id: 'u-1', grant: grant([Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.BUDGET_READ]) };
const ORDERER: SubcontractCaller = { id: 'u-2', grant: grant([Permission.PURCHASE_READ, Permission.PURCHASE_ORDER]) };
const ELSEWHERE: SubcontractCaller = { id: 'u-3', grant: grant([Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.BUDGET_READ], ['ws-2']) };

const row = (over: Partial<SubcontractRow> = {}): SubcontractRow => ({
  id: 'sc-1',
  worksiteId: SITE,
  supplierId: 's-1',
  supplierName: 'Bordures du Sahel',
  label: 'Bordures',
  amount: 80_000_000,
  retentionRateBp: 500,
  version: 1,
  taskIds: ['t-1'],
  lastStatement: { id: 'st-1', percent: 40, statedOn: '2026-12-10', byId: 'u-1', amount: 32_000_000 },
  paid: 10_000_000,
  ...over,
});

function port(over: Partial<SubcontractPort> = {}): SubcontractPort {
  return {
    byRequestId: vi.fn(async () => null),
    worksiteOf: vi.fn(async () => SITE),
    supplierLive: vi.fn(async () => true),
    list: vi.fn(async () => [row()]),
    create: vi.fn(async () => 'sc-new'),
    change: vi.fn(async () => 'changed' as const),
    remove: vi.fn(async () => 'removed' as const),
    amendments: vi.fn(async () => []),
    statementByRequestId: vi.fn(async () => null),
    state: vi.fn(async () => 'st-new'),
    statements: vi.fn(async () => []),
    ...over,
  };
}
const names = (): AccountNames => ({ names: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, firstName: 'Karim', lastName: 'Trabelsi' }))) }) as unknown as AccountNames;

const sent = (over: Record<string, unknown> = {}) => ({ requestId: 'r-1', supplierId: 's-1', label: ' Bordures ', amount: 80_000_000, retentionRateBp: 500, taskIds: ['t-1'], ...over });
const create = (contracts: SubcontractPort, caller = BUYER, over: Record<string, unknown> = {}) =>
  new CreateSubcontractHandler(contracts).execute(new CreateSubcontractCommand('org', caller, SITE, sent(over) as never));
const update = (contracts: SubcontractPort, caller: SubcontractCaller, data: Record<string, unknown>) =>
  new UpdateSubcontractHandler(contracts).execute(new UpdateSubcontractCommand('org', caller, 'sc-1', { version: 1, ...data } as never));
const codes = (error: unknown) => (error as SubcontractRefusedException).fieldErrors!.map((one) => `${one.field}:${one.code}`).sort();

describe('the contracts read', () => {
  it('sends the money under budget:read on this worksite, a whitelist otherwise — budget:read elsewhere grants nothing', async () => {
    const contracts = port();
    const [full] = await new GetSubcontractsHandler(contracts, names()).execute(new GetSubcontractsQuery(BUYER, SITE));
    expect(full).toMatchObject({ amount: 80_000_000, certified: 32_000_000, retention: 1_600_000, paid: 10_000_000, due: 20_400_000, lastStatement: { percent: 40, on: '2026-12-10', byLabel: 'Karim Trabelsi' } });
    for (const caller of [ORDERER, ELSEWHERE]) {
      const [view] = await new GetSubcontractsHandler(contracts, names()).execute(new GetSubcontractsQuery(caller, SITE));
      expect(Object.keys(view!).sort()).toEqual([...SUBCONTRACT_FIELDS_WITHOUT_BUDGET].sort());
    }
  });

  it('reads a contract without a statement as certified 0, unnamed authors as null, and asks no name for none', async () => {
    const directory = names();
    const [view] = await new GetSubcontractsHandler(port({ list: vi.fn(async () => [row({ lastStatement: null, paid: 0 })]) }), directory).execute(new GetSubcontractsQuery(BUYER, SITE));
    expect(view).toMatchObject({ lastStatement: null, certified: 0, due: 0 });
    expect(directory.names).not.toHaveBeenCalled();
    const gone = { names: vi.fn(async () => []) } as unknown as AccountNames;
    const [unnamed] = await new GetSubcontractsHandler(port(), gone).execute(new GetSubcontractsQuery(BUYER, SITE));
    expect(unnamed!.lastStatement!.byLabel).toBeNull();
  });

  it('reads the amendments, named, of the contract’s own worksite', async () => {
    const at = new Date('2026-12-10T08:00:00Z');
    const contracts = port({ amendments: vi.fn(async () => [{ id: 'a-1', previousAmount: 1, amount: 2, reason: 'Prolongé', at, byId: null }]) });
    expect(await new GetSubcontractAmendmentsHandler(contracts, names()).execute(new GetSubcontractAmendmentsQuery('sc-1'))).toEqual([
      { id: 'a-1', previousAmount: 1, amount: 2, reason: 'Prolongé', at: at.toISOString(), byLabel: null },
    ]);
    expect(contracts.amendments).toHaveBeenCalledWith('sc-1');
    await expect(new GetSubcontractAmendmentsHandler(port({ worksiteOf: vi.fn(async () => null) }), names()).execute(new GetSubcontractAmendmentsQuery('sc-1'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('a contract created', () => {
  /** The contract kept under the key, as `sent()` asked for it. */
  const kept = (over: Partial<SubcontractKey> = {}): SubcontractKey => ({ id: 'sc-1', worksiteId: SITE, createdById: BUYER.id, requestDigest: contractDigest(SITE, sent()), ...over });

  it('gives the same author’s back on this worksite before any rule; any other use of the key 409, no id', async () => {
    const known = port({ byRequestId: vi.fn(async () => kept()), supplierLive: vi.fn(async () => false) });
    expect(await create(known)).toEqual({ id: 'sc-1', replayed: true });
    expect(known.supplierLive).not.toHaveBeenCalled();
    expect(known.create).not.toHaveBeenCalled();
    for (const found of [
      kept({ createdById: 'u-9' }),
      kept({ worksiteId: 'ws-2' }),
      kept({ createdById: null }),
      kept({ requestDigest: contractDigest(SITE, sent({ amount: 45_000_000 })) }),
    ]) {
      const error = await create(port({ byRequestId: vi.fn(async () => found) })).catch((caught: unknown) => caught);
      expect(codes(error)).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
      expect(JSON.stringify((error as Error).message)).not.toContain('sc-1');
    }
  });

  it('tells another content by anything the person entered — not by the spaces around the label, nor the order of the lines', () => {
    const asked = sent({ taskIds: ['t-2', 't-1'] });
    const same = contractDigest(SITE, asked);
    expect(contractDigest(SITE, { ...asked, requestId: 'r-2', label: 'Bordures', taskIds: ['t-1', 't-2'] })).toBe(same);
    for (const other of [{ supplierId: 's-2' }, { label: 'Caniveaux' }, { amount: 80_000_001 }, { retentionRateBp: 501 }, { taskIds: ['t-1'] }, { taskIds: ['t-1', 't-3'] }]) {
      expect([other, contractDigest(SITE, { ...asked, ...other })]).not.toEqual([other, same]);
    }
    expect(contractDigest('ws-2', asked)).not.toBe(same);
    // The lines as sent stay in their order.
    expect(asked.taskIds).toEqual(['t-2', 't-1']);
  });

  it('writes it, its label trimmed, by its author', async () => {
    const contracts = port();
    expect(await create(contracts)).toEqual({ id: 'sc-new', replayed: false });
    expect(contracts.create).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, requestId: 'r-1', requestDigest: contractDigest(SITE, sent()), supplierId: 's-1', label: 'Bordures', amount: 80_000_000, retentionRateBp: 500, taskIds: ['t-1'], createdById: BUYER.id });
  });

  it('says every rule at once, then the supplier', async () => {
    const error = await create(port(), BUYER, { amount: 1.5, retentionRateBp: 10_001, taskIds: ['t-1', 't-1'] }).catch((caught: unknown) => caught);
    expect(codes(error)).toEqual([`amount:${SUBCONTRACT_ERRORS.amountRange}`, `retentionRateBp:${SUBCONTRACT_ERRORS.invalid}`, `taskIds:${SUBCONTRACT_ERRORS.invalid}`].sort());
    expect(codes(await create(port(), BUYER, { taskIds: [] }).catch((caught: unknown) => caught))).toEqual([`taskIds:${SUBCONTRACT_ERRORS.invalid}`]);
    const unknown = await create(port({ supplierLive: vi.fn(async () => false) })).catch((caught: unknown) => caught);
    expect(codes(unknown)).toEqual([`supplierId:${SUBCONTRACT_ERRORS.supplierUnknown}`]);
    expect((unknown as SubcontractRefusedException).kind).toBe('not-found');
  });

  it('gives back the contract kept by a request sent at the same time; passes on any other refusal', async () => {
    const byRequestId = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(kept());
    const taken = new SubcontractRefusedException('requestId', SUBCONTRACT_ERRORS.requestIdTaken);
    expect(await create(port({ byRequestId, create: vi.fn(async () => Promise.reject(taken)) }))).toEqual({ id: 'sc-1', replayed: true });
    // Taken and gone again: the refusal stands.
    await expect(create(port({ create: vi.fn(async () => Promise.reject(taken)) }))).rejects.toBe(taken);
    const leaf = new SubcontractRefusedException('taskIds', SUBCONTRACT_ERRORS.taskNotLeaf);
    await expect(create(port({ create: vi.fn(async () => Promise.reject(leaf)) }))).rejects.toBe(leaf);
  });
});

describe('a contract changed', () => {
  it('refuses an amount without budget:read on this worksite before any rule — 403, never a comparison', async () => {
    for (const caller of [ORDERER, ELSEWHERE]) {
      const contracts = port();
      await expect(update(contracts, caller, { amount: 1 })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(update(contracts, caller, { amount: -5 })).rejects.toBeInstanceOf(ForbiddenException);
      expect(contracts.change).not.toHaveBeenCalled();
    }
  });

  it('amends with a reason said, trimmed and within bounds; a reason alone or lines repeated are refused', async () => {
    const contracts = port();
    await update(contracts, BUYER, { amount: 90_000_000, amendmentReason: '  Prolongé  ' });
    expect(contracts.change).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, id: 'sc-1', version: 1, byId: BUYER.id, amendment: { amount: 90_000_000, reason: 'Prolongé' } });
    for (const amendmentReason of [undefined, '', '  ']) {
      expect(codes(await update(port(), BUYER, { amount: 90_000_000, amendmentReason }).catch((caught: unknown) => caught))).toEqual([`amendmentReason:${SUBCONTRACT_ERRORS.amendmentNeedsReason}`]);
    }
    expect(codes(await update(port(), BUYER, { amount: 90_000_000, amendmentReason: 'a'.repeat(SUBCONTRACT_REASON_MAX + 1) }).catch((caught: unknown) => caught))).toEqual([`amendmentReason:${SUBCONTRACT_ERRORS.invalid}`]);
    expect(codes(await update(port(), BUYER, { amount: 0, amendmentReason: 'x' }).catch((caught: unknown) => caught))).toEqual([`amount:${SUBCONTRACT_ERRORS.amountRange}`]);
    expect(codes(await update(port(), ORDERER, { amendmentReason: 'Seul' }).catch((caught: unknown) => caught))).toEqual([`amendmentReason:${SUBCONTRACT_ERRORS.invalid}`]);
    expect(codes(await update(port(), ORDERER, { taskIds: ['t-1', 't-1'] }).catch((caught: unknown) => caught))).toEqual([`taskIds:${SUBCONTRACT_ERRORS.invalid}`]);
  });

  it('changes the label and the lines without budget:read; 404 when the contract is gone', async () => {
    const contracts = port();
    await update(contracts, ORDERER, { label: ' RN7 ', taskIds: ['t-2'] });
    expect(contracts.change).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, id: 'sc-1', version: 1, byId: ORDERER.id, label: 'RN7', taskIds: ['t-2'] });
    await expect(update(port({ change: vi.fn(async () => null) }), ORDERER, { label: 'x' })).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(update(port({ worksiteOf: vi.fn(async () => null) }), ORDERER, { label: 'x' })).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('deletes one of its worksite, 404 when gone', async () => {
    const contracts = port();
    await new DeleteSubcontractHandler(contracts).execute(new DeleteSubcontractCommand('org', 'sc-1'));
    expect(contracts.remove).toHaveBeenCalledWith('org', SITE, 'sc-1');
    await expect(new DeleteSubcontractHandler(port({ remove: vi.fn(async () => null) })).execute(new DeleteSubcontractCommand('org', 'sc-1'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('a statement', () => {
  const NOW = new Date('2026-12-11T10:00:00Z');
  const sent = (over: Record<string, unknown> = {}) => ({ requestId: 'r-1', basedOn: null, percent: 40, on: '2026-12-11', ...over });
  const state = (contracts: SubcontractPort, caller = BUYER, over: Record<string, unknown> = {}) =>
    new CreateSubcontractStatementHandler(contracts).execute(new CreateSubcontractStatementCommand('org', caller, 'sc-1', sent(over) as never, NOW));

  /** The statement kept under the key, as `sent()` asked for it. */
  const kept = (over: Partial<SubcontractStatementKey> = {}): SubcontractStatementKey => ({ id: 'st-1', worksiteId: SITE, subcontractId: 'sc-1', byId: BUYER.id, percent: 40, statedOn: '2026-12-11', reason: null, ...over });

  it('gives the same one back to its author on this worksite and contract, before any rule; any other use 409', async () => {
    // Kept under rules since changed: none is asked again.
    const known = port({ statementByRequestId: vi.fn(async () => kept({ percent: 500, reason: 'Reprise' })) });
    expect(await state(known, BUYER, { percent: 500, reason: ' Reprise ' })).toEqual({ id: 'st-1', replayed: true });
    expect(known.state).not.toHaveBeenCalled();
    for (const found of [
      kept({ subcontractId: 'sc-2' }),
      kept({ worksiteId: 'ws-2' }),
      kept({ byId: 'u-9' }),
      kept({ byId: null }),
      kept({ percent: 41 }),
      kept({ statedOn: '2026-12-10' }),
      kept({ reason: 'Reprise' }),
    ]) {
      expect(codes(await state(port({ statementByRequestId: vi.fn(async () => found) })).catch((caught: unknown) => caught))).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
    }
  });

  it('writes it with its reason trimmed, or none; says every rule at once', async () => {
    const contracts = port();
    expect(await state(contracts, ORDERER, { reason: '  Reprise  ' })).toEqual({ id: 'st-new', replayed: false });
    expect(contracts.state).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, subcontractId: 'sc-1', requestId: 'r-1', basedOn: null, percent: 40, on: '2026-12-11', reason: 'Reprise', byId: ORDERER.id });
    await state(contracts, ORDERER, { reason: null });
    expect(contracts.state).toHaveBeenLastCalledWith(expect.objectContaining({ reason: null }));
    const error = await state(port(), BUYER, { percent: 100.5, on: '2026-12-12', reason: ' ' }).catch((caught: unknown) => caught);
    expect(codes(error)).toEqual([`on:${SUBCONTRACT_ERRORS.invalid}`, `percent:${SUBCONTRACT_ERRORS.percentRange}`, `reason:${SUBCONTRACT_ERRORS.invalid}`]);
    expect(codes(await state(port(), BUYER, { reason: 'a'.repeat(SUBCONTRACT_REASON_MAX + 1) }).catch((caught: unknown) => caught))).toEqual([`reason:${SUBCONTRACT_ERRORS.invalid}`]);
    // 11:00 in Tunis on the 11th: the 11th is today, taken; the 12th is ahead.
    expect(await state(port(), BUYER, { on: '2026-12-11' })).toMatchObject({ replayed: false });
  });

  it('gives back the one kept by a request sent at once; 404 when the contract is gone', async () => {
    const statementByRequestId = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(kept());
    const taken = new SubcontractRefusedException('requestId', SUBCONTRACT_ERRORS.requestIdTaken);
    expect(await state(port({ statementByRequestId, state: vi.fn(async () => Promise.reject(taken)) }))).toEqual({ id: 'st-1', replayed: true });
    await expect(state(port({ state: vi.fn(async () => Promise.reject(taken)) }))).rejects.toBe(taken);
    await expect(state(port({ state: vi.fn(async () => null) }))).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(state(port({ worksiteOf: vi.fn(async () => null) }))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('reads them with their amount under budget:read on this worksite only', async () => {
    const rows = [{ id: 'st-1', percent: 40, statedOn: '2026-12-10', reason: null, byId: 'u-1', amount: 32_000_000 }];
    const contracts = port({ statements: vi.fn(async () => rows) });
    expect(await new GetSubcontractStatementsHandler(contracts, names()).execute(new GetSubcontractStatementsQuery(BUYER, 'sc-1'))).toEqual([
      { id: 'st-1', percent: 40, on: '2026-12-10', reason: null, byLabel: 'Karim Trabelsi', amount: 32_000_000 },
    ]);
    for (const caller of [ORDERER, ELSEWHERE]) {
      const [plain] = await new GetSubcontractStatementsHandler(contracts, names()).execute(new GetSubcontractStatementsQuery(caller, 'sc-1'));
      expect(Object.keys(plain!).sort()).toEqual(['byLabel', 'id', 'on', 'percent', 'reason']);
    }
  });
});
