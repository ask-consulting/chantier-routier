import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DEMO_ORGANIZATION_ID, SUBCONTRACT_AMOUNT_MAX, SUBCONTRACT_ERRORS, SUBCONTRACT_LABEL_MAX, SUBCONTRACT_RETENTION_MAX_BP, UserRole } from '@chantia/shared';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { SubcontractRepository } from '../../src/app/subcontract/infrastructure/subcontract.repository';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { atOnce, harness, ROUNDS } from './harness';

/** What a request leaves under its key: worked out by the routes. */
const DIGEST = '0123456789abcdef'.repeat(4);

/**
 * The contracts of a worksite in the database (docs/35 §6): the tables, their
 * bounds and keys, the frozen statements and amendments, the planning that
 * keeps a line a contract covers, the demonstration's purge — and the
 * repository on the real database, through the tenant filter. The routes come
 * with the next PR, which reads all of it back over HTTP.
 */
describe('the subcontracts, in the database', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Bordures du Sahel' } });
    const task = (worksiteId = first.id) => h.base.worksiteTask.create({ data: { organizationId, worksiteId, level: 'task', sortOrder: 1, label: `Bordures ${randomUUID().slice(0, 4)}` } });
    return { organizationId, accounts, first, second, supplier, task };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;
  const repository = () => new SubcontractRepository(h.prisma);
  const created = async (c: Company, taskIds?: string[]) =>
    h.as(c.organizationId, async () =>
      repository().create({
        organizationId: c.organizationId,
        worksiteId: c.first.id,
        requestId: randomUUID(),
        requestDigest: DIGEST,
        supplierId: c.supplier.id,
        label: 'Bordures PK 2+000 – 4+500',
        amount: 80_000_000,
        retentionRateBp: 500,
        taskIds: taskIds ?? [(await c.task()).id],
        createdById: c.accounts[1]!.id,
      }),
    );
  const stated = (c: Company, subcontractId: string, percent: number, amount: number, byId: string | null = c.accounts[1]!.id) =>
    h.base.subcontractStatement.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, subcontractId, percent, amount: BigInt(amount), statedOn: new Date('2026-12-10T00:00:00Z'), byId, requestId: randomUUID() },
    });

  it('writes a contract through the repository and reads it back: its lines, supplier, last statement and what is paid — another company’s worksite reads none', async () => {
    const c = await aCompany();
    const lines = [(await c.task()).id, (await c.task()).id];
    const id = await created(c, lines);
    await stated(c, id, 10, 8_000_000);
    await stated(c, id, 40, 32_000_000);
    await h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, type: 'subcontracting', subcontractId: id, amount: 10_000_000n, date: new Date('2026-12-05T00:00:00Z'), paidFrom: 'company' } });
    const [read] = await h.as(c.organizationId, () => repository().list(c.first.id));
    expect(read).toMatchObject({ id, supplierName: 'Bordures du Sahel', amount: 80_000_000, retentionRateBp: 500, version: 1, paid: 10_000_000, lastStatement: { percent: 40, statedOn: '2026-12-10', amount: 32_000_000 } });
    expect([...read!.taskIds].sort()).toEqual([...lines].sort());
    const { requestId } = await h.base.subcontract.findUniqueOrThrow({ where: { id } });
    expect(await h.as(c.organizationId, () => repository().byRequestId(requestId))).toEqual({ id, worksiteId: c.first.id, createdById: c.accounts[1]!.id, requestDigest: DIGEST });
    const other = await aCompany();
    expect(await h.as(other.organizationId, () => repository().list(c.first.id))).toEqual([]);
    expect(await h.as(other.organizationId, () => repository().worksiteOf(id))).toBeNull();
  });

  it('keeps statements and amendments frozen; an author erased leaves them, unnamed', async () => {
    const c = await aCompany();
    const id = await created(c);
    const statement = await stated(c, id, 10, 8_000_000, c.accounts[2]!.id);
    await h.base.subcontractAmendment.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, subcontractId: id, previousAmount: 80_000_000n, amount: 90_000_000n, reason: 'Prolongé', byId: c.accounts[2]!.id } });
    await expect(h.base.subcontractStatement.update({ where: { id: statement.id }, data: { percent: 20 } })).rejects.toThrow(/never changed/);
    await expect(h.base.subcontractStatement.delete({ where: { id: statement.id } })).rejects.toThrow(/never deleted/);
    await expect(h.base.subcontractAmendment.updateMany({ where: { subcontractId: id }, data: { amount: 1n } })).rejects.toThrow(/never changed/);
    await expect(h.base.subcontractAmendment.deleteMany({ where: { subcontractId: id } })).rejects.toThrow(/never deleted/);
    // The negative control: the author set to null with anything else changed is refused.
    await expect(h.base.subcontractStatement.update({ where: { id: statement.id }, data: { byId: null, percent: 20 } })).rejects.toThrow(/never changed/);
    await expect(h.base.subcontractAmendment.updateMany({ where: { subcontractId: id }, data: { byId: null, amount: 1n } })).rejects.toThrow(/never changed/);
    await h.base.userAccess.deleteMany({ where: { userId: c.accounts[2]!.id } });
    await h.base.user.delete({ where: { id: c.accounts[2]!.id } });
    expect(await h.base.subcontractStatement.findUniqueOrThrow({ where: { id: statement.id }, select: { percent: true, byId: true } })).toEqual({ percent: 10, byId: null });
    expect(await h.base.subcontractAmendment.findMany({ where: { subcontractId: id }, select: { amount: true, byId: true } })).toEqual([{ amount: 90_000_000n, byId: null }]);
  });

  it('bounds as shared does, and keeps a contract, a statement, an amendment and a payment on one worksite', async () => {
    const c = await aCompany();
    const id = await created(c);
    const row = (over: object) =>
      h.base.subcontract.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, supplierId: c.supplier.id, label: 'x', amount: 1n, requestId: randomUUID(), requestDigest: DIGEST, ...over } });
    await expect(row({ amount: BigInt(SUBCONTRACT_AMOUNT_MAX + 1) })).rejects.toThrow(/ck_subcontracts_amount/);
    await expect(row({ amount: 0n })).rejects.toThrow(/ck_subcontracts_amount/);
    await expect(row({ retentionRateBp: SUBCONTRACT_RETENTION_MAX_BP + 1 })).rejects.toThrow(/ck_subcontracts_retention/);
    await expect(row({ label: 'x'.repeat(SUBCONTRACT_LABEL_MAX + 1) })).rejects.toThrow(/ck_subcontracts_label/);
    await expect(row({ label: '  ' })).rejects.toThrow(/ck_subcontracts_label/);
    for (const requestDigest of ['', 'x', DIGEST.slice(1), `${DIGEST}a`, DIGEST.toUpperCase(), `${DIGEST}\n`]) {
      await expect(row({ requestDigest })).rejects.toThrow(/ck_subcontracts_request_digest/);
    }
    await row({ amount: BigInt(SUBCONTRACT_AMOUNT_MAX), retentionRateBp: SUBCONTRACT_RETENTION_MAX_BP, label: 'x'.repeat(SUBCONTRACT_LABEL_MAX) });
    await expect(row({ worksiteId: (await aCompany()).first.id })).rejects.toThrow(/fk_subcontracts_worksites/);
    await expect(
      h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, type: 'subcontracting', subcontractId: id, amount: 1n, date: new Date(), paidFrom: 'company' } }),
    ).rejects.toThrow(/fk_expenses_subcontracts/);
    await expect(
      h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, type: 'materials', subcontractId: id, amount: 1n, date: new Date(), paidFrom: 'company' } }),
    ).rejects.toThrow(/ck_expenses_subcontract_type/);
    await expect(
      h.base.subcontractStatement.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, subcontractId: id, percent: 1, amount: 1n, statedOn: new Date(), requestId: randomUUID() } }),
    ).rejects.toThrow(/fk_subcontract_statements_subcontracts/);
    await expect(stated(c, id, 101, 1)).rejects.toThrow(/ck_subcontract_statements_percent/);
  });

  it('keeps a line a contract covers: the planning counts it and says taskHasRecords — never by the restricting key alone', async () => {
    const c = await aCompany();
    const line = await c.task();
    await created(c, [line.id]);
    // The key restricts too, and is caught as a key not counted: the count must say it first.
    const warned = vi.spyOn(Logger.prototype, 'warn');
    try {
      const outcome = await h.as(c.organizationId, () => new WorksitePlanRepository(h.prisma).deleteLine(line.id));
      expect(outcome.kind).toBe('records');
      expect(warned).not.toHaveBeenCalled();
    } finally {
      warned.mockRestore();
    }
    expect(await h.base.worksiteTask.count({ where: { id: line.id } })).toBe(1);
  });

  const under = (parentId: string) => ({ parentId, label: 'Dessous', afterId: null, plannedStart: null, plannedEnd: null });
  const plan = () => new WorksitePlanRepository(h.prisma);

  it('adds no line under one a contract covers: inUse — taken once the contract covers it no more', async () => {
    const c = await aCompany();
    const [covered, free] = [await c.task(), await c.task()];
    const id = await created(c, [covered.id]);
    const add = (parentId: string) => h.as(c.organizationId, () => plan().addLine(c.organizationId, c.first.id, under(parentId)));
    expect(await add(covered.id)).toEqual({ kind: 'inUse' });
    expect(await h.base.worksiteTask.count({ where: { parentId: covered.id } })).toBe(0);
    await h.as(c.organizationId, () => repository().change({ organizationId: c.organizationId, worksiteId: c.first.id, id, version: 1, taskIds: [free.id], byId: c.accounts[1]!.id }));
    expect((await add(covered.id)).kind).toBe('added');
    expect(await add(free.id)).toEqual({ kind: 'inUse' });
  });

  it('keeps the whole planning while a contract covers one of its lines, by a key it knows', async () => {
    const c = await aCompany();
    const line = await c.task();
    await c.task();
    await created(c, [line.id]);
    const warned = vi.spyOn(Logger.prototype, 'warn');
    try {
      expect(await h.as(c.organizationId, () => plan().deleteAll(c.first.id))).toBe('records');
      expect(warned).not.toHaveBeenCalled();
    } finally {
      warned.mockRestore();
    }
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(2);
  });

  it('takes one of a line added under, and a contract made on, the same line at once — never both', async () => {
    const c = await aCompany();
    for (let round = 0; round < ROUNDS; round++) {
      const line = await c.task();
      const add = () => h.as(c.organizationId, () => plan().addLine(c.organizationId, c.first.id, under(line.id)));
      const cover = () => created(c, [line.id]);
      const [added, covered] = round % 2 ? await atOnce<unknown>([add, cover]) : (await atOnce<unknown>([cover, add])).reverse();
      const below = await h.base.worksiteTask.count({ where: { parentId: line.id } });
      const contracts = await h.base.subcontractTask.count({ where: { taskId: line.id } });
      expect(below + contracts).toBe(1);
      expect(added).toMatchObject({ status: 'fulfilled', value: { kind: below ? 'added' : 'inUse' } });
      if (below) {
        expect(covered).toMatchObject({ status: 'rejected', reason: { fieldErrors: [{ field: 'taskIds', code: SUBCONTRACT_ERRORS.taskNotLeaf }] } });
      } else {
        expect(covered!.status).toBe('fulfilled');
      }
    }
  });

  it('lets the demonstration’s purge take contracts, statements, amendments and their payments', async () => {
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
    const worksite = await h.base.worksite.create({
      data: { organizationId: DEMO_ORGANIZATION_ID, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Démo', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const supplier = await h.base.supplier.create({ data: { organizationId: DEMO_ORGANIZATION_ID, name: 'Démo' } });
    const task = await h.base.worksiteTask.create({ data: { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, level: 'task', sortOrder: 1, label: 'Démo' } });
    const demo = await h.base.subcontract.create({
      data: { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, supplierId: supplier.id, label: 'Démo', amount: 1_000n, requestId: randomUUID(), requestDigest: DIGEST, tasks: { create: [{ taskId: task.id }] } },
    });
    const on = { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, subcontractId: demo.id };
    await h.base.subcontractStatement.create({ data: { ...on, percent: 10, amount: 100n, statedOn: new Date(), requestId: randomUUID() } });
    await h.base.subcontractAmendment.create({ data: { ...on, previousAmount: 900n, amount: 1_000n, reason: 'Démo' } });
    await h.base.expense.create({ data: { ...on, type: 'subcontracting', amount: 100n, date: new Date(), paidFrom: 'company' } });
    await reset(h.base);
    for (const count of [
      h.base.subcontract.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      h.base.subcontractStatement.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      h.base.subcontractAmendment.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      h.base.worksite.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
    ]) {
      expect(await count).toBe(0);
    }
  });
});
