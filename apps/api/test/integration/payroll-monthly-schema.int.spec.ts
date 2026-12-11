import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEMO_ORGANIZATION_ID, Permission, UserRole } from '@chantia/shared';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { harness } from './harness';

/** The migration's own statements, run again as written: what it does to rows that were there before it. */
const MIGRATION = readFileSync(join(__dirname, '../../prisma/migrations/20270101110000_payroll_monthly/migration.sql'), 'utf8');
const statement = (start: string): string => {
  const at = MIGRATION.indexOf(start);
  expect(at).toBeGreaterThanOrEqual(0);
  return MIGRATION.slice(at, MIGRATION.indexOf(';', at));
};

/**
 * The monthly pay's tables (docs/21, étape 2), on the real database: what the
 * constraints and the triggers hold, whatever the code above them does.
 */
describe('the monthly pay tables', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aCompany(organizationId?: string) {
    if (organizationId) {
      await h.base.organization.upsert({ where: { id: organizationId }, create: { id: organizationId, name: 'Démo' }, update: {} });
    }
    const company = organizationId ? { organizationId, accounts: [] as { id: string }[] } : await h.company([{ role: UserRole.ADMIN }]);
    const worker = (extra: object = {}) => h.base.worker.create({ data: { organizationId: company.organizationId, name: `W-${randomUUID().slice(0, 6)}`, ...extra } });
    const validation = (workerId: string, extra: object = {}) =>
      h.base.payrollLineValidation.create({
        data: { organizationId: company.organizationId, month: '2027-01', workerId, computedAmount: 1_000_000n, retainedAmount: 1_000_000n, validatedById: company.accounts[0]?.id ?? null, ...extra },
      });
    return { ...company, worker, validation };
  }

  it('pays a file with a rate by the hour, as it was, and leaves one without a rate without a basis', async () => {
    const c = await aCompany();
    const rated = await c.worker({ hourlyRate: 18_500n });
    const unrated = await c.worker();

    await h.base.$executeRawUnsafe(statement('UPDATE "public"."workers"'));

    expect(await h.base.worker.findUniqueOrThrow({ where: { id: rated.id } })).toMatchObject({ payBasis: 'hour', rate: 18_500n, hourlyRate: 18_500n });
    expect(await h.base.worker.findUniqueOrThrow({ where: { id: unrated.id } })).toMatchObject({ payBasis: null, rate: null });
  });

  it('leaves a file whose rate is out of bounds without a basis, and runs to the end', async () => {
    const c = await aCompany();
    const above = await c.worker({ hourlyRate: 2_000_000_000n });
    const zero = await c.worker({ hourlyRate: 0n });
    const rated = await c.worker({ hourlyRate: 18_500n });

    await h.base.$executeRawUnsafe(statement('UPDATE "public"."workers"'));

    const file = (id: string) => h.base.worker.findUniqueOrThrow({ where: { id } });
    expect(await file(above.id)).toMatchObject({ payBasis: null, rate: null, hourlyRate: 2_000_000_000n });
    expect(await file(zero.id)).toMatchObject({ payBasis: null, rate: null, hourlyRate: 0n });
    expect(await file(rated.id)).toMatchObject({ payBasis: 'hour', rate: 18_500n });
  });

  it('gives payroll:validate to whoever manages the pay, once, and to nobody else', async () => {
    const c = await aCompany();
    const profile = (permissions: string[]) => h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
    const manages = await profile([Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE]);
    const reads = await profile([Permission.PAYROLL_READ]);
    const already = await profile([Permission.PAYROLL_MANAGE, Permission.PAYROLL_VALIDATE]);

    const grant = statement('UPDATE "public"."access_profiles"');
    await h.base.$executeRawUnsafe(grant);
    await h.base.$executeRawUnsafe(grant);

    const permissions = async (id: string) => (await h.base.accessProfile.findUniqueOrThrow({ where: { id } })).permissions;
    expect(await permissions(manages.id)).toEqual([Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE, Permission.PAYROLL_VALIDATE]);
    expect(await permissions(reads.id)).toEqual([Permission.PAYROLL_READ]);
    expect(await permissions(already.id)).toEqual([Permission.PAYROLL_MANAGE, Permission.PAYROLL_VALIDATE]);
  });

  it('holds a rate only with its basis, above zero and at most a thousand million', async () => {
    const c = await aCompany();
    await expect(c.worker({ rate: 1_000n })).rejects.toThrow(/ck_workers_rate/);
    await expect(c.worker({ payBasis: 'month', rate: 0n })).rejects.toThrow(/ck_workers_rate/);
    await expect(c.worker({ payBasis: 'month', rate: 1_000_000_001n })).rejects.toThrow(/ck_workers_rate/);
    await expect(c.worker({ payBasis: 'month', rate: 1_000_000_000n })).resolves.toBeDefined();
    // A basis without a rate yet: chosen, the amount still to set.
    await expect(c.worker({ payBasis: 'day' })).resolves.toBeDefined();
  });

  it('holds an absence with its part, and a whole day only on a day absent', async () => {
    const c = await aCompany();
    const worker = await c.worker();
    const worksite = await h.base.worksite.create({ data: { organizationId: c.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    let day = 1;
    const sheet = (extra: object) =>
      h.base.timesheet.create({
        data: { organizationId: c.organizationId, worksiteId: worksite.id, workerId: worker.id, date: new Date(`2027-01-${String(day++).padStart(2, '0')}T00:00:00Z`), hoursWorked: 0, ...extra },
      });

    await expect(sheet({ present: false, absence: 'paid_leave' })).rejects.toThrow(/ck_timesheets_absence_part/);
    await expect(sheet({ present: false, absencePart: 'full' })).rejects.toThrow(/ck_timesheets_absence_part/);
    await expect(sheet({ present: true, absence: 'paid_leave', absencePart: 'full' })).rejects.toThrow(/ck_timesheets_absence_full/);
    await expect(sheet({ present: true, hoursWorked: 4, absence: 'unpaid_leave', absencePart: 'half' })).resolves.toBeDefined();
    await expect(sheet({ present: false, absence: 'unjustified', absencePart: 'full' })).resolves.toBeDefined();
  });

  it('keeps a validation as written: another amount only with its reason, never changed, never deleted', async () => {
    const c = await aCompany();
    const worker = await c.worker();
    await expect(c.validation(worker.id, { retainedAmount: 900_000n })).rejects.toThrow(/ck_payroll_line_validations_reason/);
    await expect(c.validation(worker.id, { month: '2027-13' })).rejects.toThrow(/ck_payroll_line_validations_month/);
    // A reason is never blank, nor longer than 500 characters — even with the amount worked out.
    await expect(c.validation(worker.id, { reason: '   ' })).rejects.toThrow(/ck_payroll_line_validations_reason_text/);
    await expect(c.validation(worker.id, { reason: 'x'.repeat(501) })).rejects.toThrow(/ck_payroll_line_validations_reason_text/);
    await expect(c.validation(worker.id, { reason: 'x'.repeat(500) })).resolves.toBeDefined();
    // Advances past the gross: worked out below zero, kept at zero with its reason.
    await expect(c.validation(worker.id, { computedAmount: -5_000n, retainedAmount: 0n, reason: 'avances au-delà du brut' })).resolves.toBeDefined();
    const kept = await c.validation(worker.id);

    await expect(h.base.payrollLineValidation.update({ where: { id: kept.id }, data: { retainedAmount: 1n, reason: 'x' } })).rejects.toThrow(/never changed/);
    await expect(h.base.payrollLineValidation.delete({ where: { id: kept.id } })).rejects.toThrow(/never deleted/);
    // Its validator's account erased: the name goes, nothing else may with it.
    await expect(h.base.payrollLineValidation.update({ where: { id: kept.id }, data: { validatedById: null, reason: 'x' } })).rejects.toThrow(/never changed/);
    await expect(h.base.payrollLineValidation.update({ where: { id: kept.id }, data: { validatedById: null } })).resolves.toMatchObject({ validatedById: null });
  });

  it('names only a worker of the same company', async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const theirWorker = await theirs.worker();
    await expect(mine.validation(theirWorker.id)).rejects.toMatchObject({ code: 'P2003' });
  });

  it('goes with the demo when it is reset — the validations and the rule included', async () => {
    const demo = await aCompany(DEMO_ORGANIZATION_ID);
    const worker = await demo.worker({ payBasis: 'month', rate: 1_200_000n });
    await demo.validation(worker.id);
    await h.base.payrollSettings.upsert({ where: { organizationId: DEMO_ORGANIZATION_ID }, create: { organizationId: DEMO_ORGANIZATION_ID, salaryChangeRule: 'wholeMonth' }, update: {} });

    await reset(h.base);

    expect(await h.base.payrollLineValidation.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
    expect(await h.base.payrollSettings.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
    expect(await h.base.worker.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
  });
});
