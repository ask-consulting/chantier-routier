import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { Permission, SUBCONTRACT_ERRORS, SUBCONTRACT_FIELDS_WITHOUT_BUDGET, SUBCONTRACT_REASON_MAX, type IAccessGrant } from '@chantia/shared';
import type { AccountNames } from '@shared/accounts/account-names.port';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import {
  CreateSubcontractCommand,
  CreateSubcontractHandler,
  DeleteSubcontractCommand,
  DeleteSubcontractHandler,
  GetSubcontractsHandler,
  GetSubcontractsQuery,
  type SubcontractCaller,
  UpdateSubcontractCommand,
  UpdateSubcontractHandler,
} from './application/subcontract.handlers';
import { SubcontractRefusedException } from './domain/subcontract.exceptions';
import type { SubcontractPort, SubcontractRow } from './domain/subcontract.port';
import { SubcontractRepository } from './infrastructure/subcontract.repository';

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

});

describe('a contract created', () => {
  it('gives the same author’s back on this worksite before any rule; any other use of the key 409, no id', async () => {
    const kept = port({ byRequestId: vi.fn(async () => ({ id: 'sc-1', worksiteId: SITE, createdById: BUYER.id })) });
    expect(await create(kept, BUYER, { amount: 0, supplierId: 'gone' })).toEqual({ id: 'sc-1', replayed: true });
    expect(kept.supplierLive).not.toHaveBeenCalled();
    expect(kept.create).not.toHaveBeenCalled();
    for (const found of [
      { id: 'sc-1', worksiteId: SITE, createdById: 'u-9' },
      { id: 'sc-1', worksiteId: 'ws-2', createdById: BUYER.id },
      { id: 'sc-1', worksiteId: SITE, createdById: null },
    ]) {
      const error = await create(port({ byRequestId: vi.fn(async () => found) })).catch((caught: unknown) => caught);
      expect(codes(error)).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
      expect(JSON.stringify((error as Error).message)).not.toContain('sc-1');
    }
  });

  it('writes it, its label trimmed, by its author', async () => {
    const contracts = port();
    expect(await create(contracts)).toEqual({ id: 'sc-new', replayed: false });
    expect(contracts.create).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, requestId: 'r-1', supplierId: 's-1', label: 'Bordures', amount: 80_000_000, retentionRateBp: 500, taskIds: ['t-1'], createdById: BUYER.id });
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
    const byRequestId = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'sc-1', worksiteId: SITE, createdById: BUYER.id });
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

describe('the repository', () => {
  /** A client whose raw reads answer in turn, and whose transaction runs on the same fakes. */
  function prisma(raw: unknown[][], over: Record<string, unknown> = {}) {
    const tx = {
      $queryRaw: vi.fn(async () => raw.shift() ?? []),
      subcontract: { create: vi.fn(async () => ({ id: 'sc-new' })), update: vi.fn(), delete: vi.fn() },
      subcontractTask: { deleteMany: vi.fn(), createMany: vi.fn() },
      subcontractAmendment: { create: vi.fn(), count: vi.fn(async () => 0) },
      subcontractStatement: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
      expense: { count: vi.fn(async () => 0) },
      ...over,
    };
    const client = { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) };
    return { tx, client: client as unknown as TenantPrismaClient };
  }
  const contract = { organizationId: 'org', worksiteId: SITE, requestId: 'r-1', supplierId: 's-1', label: 'x', amount: 10, retentionRateBp: 0, taskIds: ['t-2', 't-1'], createdById: 'u-1' };
  const open = [{ status: 'in_progress' }];

  it('creates under the worksite’s and the lines’ locks: a completed worksite, an unknown line, a line with lines below refused', async () => {
    const ok = prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 0 }]]);
    expect(await new SubcontractRepository(ok.client).create(contract)).toBe('sc-new');
    await expect(new SubcontractRepository(prisma([[{ status: 'completed' }]]).client).create(contract)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.worksiteCompleted }] });
    await expect(new SubcontractRepository(prisma([open, [{ id: 't-1' }]]).client).create(contract)).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(new SubcontractRepository(prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 1 }]]).client).create(contract)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.taskNotLeaf }] });
  });

  it('turns the key’s unique violation into requestIdTaken, and passes on anything else', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' });
    const taken = prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 0 }]], { subcontract: { create: vi.fn(async () => Promise.reject(unique)) } });
    await expect(new SubcontractRepository(taken.client).create(contract)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.requestIdTaken }] });
    const other = new Error('down');
    const failing = prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 0 }]], { subcontract: { create: vi.fn(async () => Promise.reject(other)) } });
    await expect(new SubcontractRepository(failing.client).create(contract)).rejects.toBe(other);
  });

  const change = { organizationId: 'org', worksiteId: SITE, id: 'sc-1', version: 1, byId: 'u-1' };
  const held = [{ version: 1, amount: 80n }];

  it('changes under the contract’s lock: unknown null, stale refused, below the certified refused', async () => {
    expect(await new SubcontractRepository(prisma([open, []]).client).change(change)).toBeNull();
    await expect(new SubcontractRepository(prisma([open, [{ version: 2, amount: 80n }]]).client).change(change)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.stale }] });
    const certified = { subcontractStatement: { findFirst: vi.fn(async () => ({ amount: 50n })), count: vi.fn() } };
    await expect(new SubcontractRepository(prisma([open, held], certified).client).change({ ...change, amendment: { amount: 49, reason: 'r' } })).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.amountBelowCertified }] });
    const atCertified = prisma([open, held], certified);
    expect(await new SubcontractRepository(atCertified.client).change({ ...change, amendment: { amount: 50, reason: 'r' } })).toBe('changed');
    expect(atCertified.tx.subcontractAmendment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ previousAmount: 80n, amount: 50n, reason: 'r', byId: 'u-1' }) });
    expect(atCertified.tx.subcontract.update).toHaveBeenCalledWith({ where: { id: 'sc-1' }, data: { version: { increment: 1 }, amount: 50n } });
  });

  it('writes no amendment for the same amount; replaces the lines under their locks', async () => {
    const same = prisma([open, held]);
    await new SubcontractRepository(same.client).change({ ...change, amendment: { amount: 80, reason: 'r' }, label: 'RN7' });
    expect(same.tx.subcontractAmendment.create).not.toHaveBeenCalled();
    expect(same.tx.subcontractStatement.findFirst).not.toHaveBeenCalled();
    expect(same.tx.subcontract.update).toHaveBeenCalledWith({ where: { id: 'sc-1' }, data: { version: { increment: 1 }, label: 'RN7' } });
    const lines = prisma([open, held, [{ id: 't-3' }], [{ n: 0 }]]);
    await new SubcontractRepository(lines.client).change({ ...change, taskIds: ['t-3'] });
    expect(lines.tx.subcontractTask.deleteMany).toHaveBeenCalledWith({ where: { subcontractId: 'sc-1' } });
    expect(lines.tx.subcontractTask.createMany).toHaveBeenCalledWith({ data: [{ subcontractId: 'sc-1', taskId: 't-3', organizationId: 'org', worksiteId: SITE }] });
  });

  it('deletes only a contract with nothing on it', async () => {
    expect(await new SubcontractRepository(prisma([open, []]).client).remove('org', SITE, 'sc-1')).toBeNull();
    const empty = prisma([open, held]);
    expect(await new SubcontractRepository(empty.client).remove('org', SITE, 'sc-1')).toBe('removed');
    expect(empty.tx.subcontract.delete).toHaveBeenCalledWith({ where: { id: 'sc-1' } });
    for (const over of [
      { expense: { count: vi.fn(async () => 1) } },
      { subcontractAmendment: { create: vi.fn(), count: vi.fn(async () => 1) } },
      { subcontractStatement: { findFirst: vi.fn(), count: vi.fn(async () => 1) } },
    ]) {
      const used = prisma([open, held], over);
      await expect(new SubcontractRepository(used.client).remove('org', SITE, 'sc-1')).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.subcontractInUse }] });
      expect(used.tx.subcontract.delete).not.toHaveBeenCalled();
    }
  });
});

