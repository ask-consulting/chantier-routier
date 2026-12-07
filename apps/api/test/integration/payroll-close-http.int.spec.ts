import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { monthOf, PAYROLL_ERRORS, Permission, UserRole, type IPayrollMonth, type IPayStatement } from '@chantia/shared';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { PAYROLL_HANDLERS } from '../../src/app/payroll/application/payroll.handlers';
import { PAYROLL_PORT, type LumpSumPaid } from '../../src/app/payroll/domain/payroll.port';
import { PayrollRepository } from '../../src/app/payroll/infrastructure/payroll.repository';
import { PayrollController } from '../../src/app/payroll/presentation/payroll.controller';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { GetWorkerRatesHandler } from '../../src/app/worker/application/queries/get-worker-rates.handler';
import { WORKER_REPOSITORY_PORT } from '../../src/app/worker/domain/ports/worker-repository.port';
import { WorkerRepository } from '../../src/app/worker/infrastructure/repositories/worker.repository';
import { PayrollRatesController } from '../../src/app/worker/presentation/controllers/payroll-rates.controller';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness } from './harness';

const SECRET = 'test-only-secret-for-the-payroll-close-spec-4b8e';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };

/**
 * Closing a month (docs/21, step D1), through HTTP with the real guards and
 * Postgres: what it freezes, the order it keeps, what it carries, and a lump
 * sum paid once — never again.
 */
describe('closing a month of pay, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [PayrollController, PayrollRatesController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: WORKER_REPOSITORY_PORT, useValue: new WorkerRepository(h.prisma) },
        { provide: PAYROLL_PORT, useValue: new PayrollRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetWorkerRatesHandler,
        ...PAYROLL_HANDLERS,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with a worksite, a worker, and tokens: who manages the pay, who only reads it. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    const manager = await holding(1, [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE]);
    const reader = await holding(2, [Permission.PAYROLL_READ]);
    const managing = await holding(3, [Permission.PAYROLL_MANAGE]);
    const worker = await h.base.worker.create({ data: { organizationId, name: 'Zied' } });
    const day = (date: string, extra: object = {}) =>
      h.base.timesheet.create({
        data: { organizationId, worksiteId: site.id, workerId: worker.id, date: new Date(`${date}T00:00:00Z`), hoursWorked: 8, present: true, payMode: 'day', rate: 40_000n, validatedAt: new Date(), ...extra },
      });
    const advance = (date: string, amount: bigint) =>
      h.base.expense.create({ data: { organizationId, worksiteId: site.id, type: 'advance', amount, date: new Date(`${date}T00:00:00Z`), paidFrom: 'worksite_cash', workerId: worker.id } });
    /** A task by the lump sum for the worker, done on that day: the trigger dates it now, so the date is set past it, in a test only. */
    const lumpTask = async (doneOn: string) => {
      const task = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: site.id, level: 'task', label: 'Bordures', sortOrder: 1 } });
      await h.base.taskWorker.create({ data: { organizationId, worksiteTaskId: task.id, workerId: worker.id, payMode: 'task', rate: 300_000n } });
      await doneAt(task.id, doneOn);
      return task;
    };
    /*
     * Why the trigger is stepped around: `tg_worksite_tasks_completed_at` dates
     * a task the moment it reaches 100 and refuses any date written by the code
     * — so a task done in a past month, the only kind a closing can pay, cannot
     * be made otherwise. `SET LOCAL` holds for this transaction only: the next
     * statement, on any connection, has the triggers back (checked below).
     */
    const doneAt = (taskId: string, doneOn: string | null) =>
      h.base.$transaction([
        h.base.$executeRaw`SET LOCAL session_replication_role = replica`,
        h.base.worksiteTask.update({ where: { id: taskId }, data: { progress: doneOn ? 100 : 90, completedAt: doneOn ? new Date(`${doneOn}T10:00:00Z`) : null } }),
      ]);
    return { organizationId, site, worker, manager, reader, managing, day, advance, lumpTask, doneAt };
  }

  const call = (token: string, method: 'GET' | 'POST', url: string) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });
  const close = (token: string, month: string) => call(token, 'POST', `/payroll/${month}/close`);
  const codes = (reply: { json: () => unknown }) => (reply.json() as Refusal).errors.map((error) => error.code);
  const current = monthOf(new Date());

  it('closes the first month, any — frozen, named, never again — then only the next, and never the month not over', async () => {
    const c = await aCompany();
    await c.day('2026-10-05');
    const closed = await close(c.manager, '2026-10');
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ month: '2026-10', closedByLabel: 'Test 1', closable: { ok: false, reason: 'alreadyClosed' }, lines: [expect.objectContaining({ gross: 40_000 })] });
    expect(closed.json()).toHaveProperty('closedAt', expect.any(String));

    const again = await close(c.manager, '2026-10');
    expect(again.statusCode).toBe(409);
    expect(codes(again)).toEqual([PAYROLL_ERRORS.alreadyClosed]);
    for (const month of ['2026-09', current]) {
      const refused = await close(c.manager, month);
      expect(refused.statusCode).toBe(409);
      expect(codes(refused)).toEqual([PAYROLL_ERRORS.notReady]);
    }
    expect((await close(c.manager, '2026-11')).statusCode).toBe(200);
    expect(await h.base.payrollMonth.count({ where: { organizationId: c.organizationId } })).toBe(2);
  });

  it('refuses a month with a day not validated or at no rate, and writes nothing', async () => {
    const c = await aCompany();
    await c.day('2026-10-05', { validatedAt: null });
    const refused = await close(c.manager, '2026-10');
    expect(refused.statusCode).toBe(409);
    expect(codes(refused)).toEqual([PAYROLL_ERRORS.notReady]);
    expect((await call(c.reader, 'GET', '/payroll/2026-10')).json()).toMatchObject({ closable: { ok: false, reason: 'daysPending' } });
    expect(await h.base.payrollMonth.count({ where: { organizationId: c.organizationId } })).toBe(0);
  });

  it('carries what a closed month left owed to the next, and keeps the frozen totals when a day comes after', async () => {
    const c = await aCompany();
    await c.day('2026-10-05');
    await c.advance('2026-10-06', 100_000n);
    expect((await close(c.manager, '2026-10')).json()).toMatchObject({ lines: [expect.objectContaining({ gross: 40_000, advances: 100_000, net: 0, owedNext: 60_000 })] });
    await c.day('2026-11-03');
    const november = (await call(c.reader, 'GET', '/payroll/2026-11')).json() as IPayrollMonth;
    expect(november.lines).toEqual([expect.objectContaining({ gross: 40_000, carriedOwed: 60_000, net: 0, owedNext: 20_000 })]);

    // A day of October validated after it closed: the month keeps what it froze, and the statement says it differs.
    await c.day('2026-10-07');
    expect(((await call(c.reader, 'GET', '/payroll/2026-10')).json() as IPayrollMonth).lines).toEqual([expect.objectContaining({ gross: 40_000 })]);
    const statement = (await call(c.reader, 'GET', `/payroll/2026-10/workers/${c.worker.id}`)).json() as IPayStatement;
    expect(statement).toMatchObject({ gross: 40_000, owedNext: 60_000, recomputedDiffers: true });
  });

  it('pays a lump sum in one closed month, never again — the task done again later, or the key written twice', async () => {
    const c = await aCompany();
    const task = await c.lumpTask('2026-10-20');
    const october = await close(c.manager, '2026-10');
    expect(october.json()).toMatchObject({ lines: [expect.objectContaining({ lumpSums: 300_000 })] });

    // Back under 100, then done again in November: nothing more to pay.
    await c.doneAt(task.id, null);
    await c.doneAt(task.id, '2026-11-12');
    const november = (await call(c.reader, 'GET', '/payroll/2026-11')).json() as IPayrollMonth;
    expect(november.lines).toEqual([]);

    // The trigger is back once the test's transaction is over: a plain write is dated by it again.
    const other = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.site.id, level: 'task', label: 'Caniveaux', sortOrder: 2 } });
    await h.base.worksiteTask.update({ where: { id: other.id }, data: { progress: 100, completedAt: new Date('2020-01-01T00:00:00Z') } });
    const dated = (await h.base.worksiteTask.findUniqueOrThrow({ where: { id: other.id } })).completedAt!;
    expect(Math.abs(dated.getTime() - Date.now())).toBeLessThan(60_000);

    // Below the code: the same lump sum frozen twice is refused by the database.
    const month = await h.base.payrollMonth.findFirstOrThrow({ where: { organizationId: c.organizationId } });
    await expect(
      h.base.payrollMonthLumpSum.create({
        data: { organizationId: c.organizationId, payrollMonthId: month.id, workerId: c.worker.id, taskId: task.id, taskLabel: 'x', worksiteName: 'x', completedOn: new Date('2026-11-12T00:00:00Z'), amount: 1n },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // What was paid keeps its task: the planning is not deleted under it.
    expect(await h.as(c.organizationId, () => new WorksitePlanRepository(h.prisma).deleteAll(c.site.id))).toBe('paid');
  });

  it('closes once when two closings meet', async () => {
    const c = await aCompany();
    await c.day('2026-10-05');
    const results = await atOnce([() => close(c.manager, '2026-10'), () => close(c.manager, '2026-10')]);
    expect(results.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0)).sort()).toEqual([200, 409]);
    expect(await h.base.payrollMonth.count({ where: { organizationId: c.organizationId } })).toBe(1);
    expect(await h.base.payrollMonthLine.count({ where: { organizationId: c.organizationId } })).toBe(1);
  });

  it('never freezes a month on a reading another closing changed — the month before closed meanwhile, or a lump sum frozen — 409, never a 500', async () => {
    const c = await aCompany();
    const task = await c.lumpTask('2026-10-20');
    await c.advance('2026-10-06', 400_000n);
    const repository = new PayrollRepository(h.prisma);
    const closing = (month: string, seenLast: string | null, lumpSums: LumpSumPaid[] = []) =>
      h.as(c.organizationId, () => repository.close(month, { organizationId: c.organizationId, by: { id: c.worker.id, label: 'x' }, at: new Date(), seenLast, lines: [], lumpSums }));

    // November worked out while nothing was closed; October closed before its lock — what October
    // leaves owed was not in November's reading: refused, never frozen without it.
    expect((await close(c.manager, '2026-10')).json()).toMatchObject({ lines: [expect.objectContaining({ owedNext: 100_000 })] });
    expect(await closing('2026-11', null)).toBe('changed');

    // The same lump sum in November's reading as October froze: the database refuses it — a 409.
    const lump: LumpSumPaid = { workerId: c.worker.id, workerName: 'Zied', taskId: task.id, taskLabel: 'Bordures', worksiteName: 'RN7', completedOn: '2026-11-12', amount: 300_000 };
    expect(await closing('2026-11', '2026-10', [lump])).toBe('changed');
    expect(await h.base.payrollMonth.count({ where: { organizationId: c.organizationId } })).toBe(1);

    // Before the last closed: said so, not as a month before still open.
    const before = await close(c.manager, '2026-09');
    expect(before.statusCode).toBe(409);
    expect((await call(c.reader, 'GET', '/payroll/2026-09')).json()).toMatchObject({ closable: { ok: false, reason: 'beforeLastClosed' } });
  });

  it('keeps a closed month in the database itself: no row of it changes or goes, whatever writes', async () => {
    const c = await aCompany();
    await c.lumpTask('2026-10-20');
    await close(c.manager, '2026-10');
    const id = (await h.base.payrollMonth.findFirstOrThrow({ where: { organizationId: c.organizationId } })).id;
    await expect(h.base.$executeRaw`UPDATE payroll_months SET closed_by_label = 'x' WHERE id = ${id}::uuid`).rejects.toThrow(/closed month cannot change/);
    await expect(h.base.$executeRaw`UPDATE payroll_month_lines SET net = 0 WHERE payroll_month_id = ${id}::uuid`).rejects.toThrow(/closed month cannot change/);
    await expect(h.base.$executeRaw`DELETE FROM payroll_month_lump_sums WHERE payroll_month_id = ${id}::uuid`).rejects.toThrow(/closed month cannot change/);
    // Another company's purge door opens nothing here.
    await expect(
      h.base.$transaction([
        h.base.$executeRaw`SELECT set_config('chantia.purge_org', ${c.organizationId}, true)`,
        h.base.$executeRaw`DELETE FROM payroll_month_lines WHERE payroll_month_id = ${id}::uuid`,
      ]),
    ).rejects.toThrow(/closed month cannot change/);
    expect(await h.base.payrollMonthLine.count({ where: { payrollMonthId: id } })).toBe(1);
  });

  it('closes a month and the next at once without losing what the first leaves owed', async () => {
    const c = await aCompany();
    await c.day('2026-10-05');
    await c.advance('2026-10-06', 100_000n);
    await c.day('2026-11-03');
    const answers = await atOnce([() => close(c.manager, '2026-10'), () => close(c.manager, '2026-11')]);
    const [october, november] = answers.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0));
    const carried = async (month: string) =>
      (await h.base.payrollMonthLine.findMany({ where: { organizationId: c.organizationId, payrollMonth: { month } } })).map((line) => Number(line.carriedOwed));
    // Nothing closed yet, either may lock first — never November frozen without what October,
    // closed before it, leaves owed.
    if (october === 200 && november === 200) {
      expect(await carried('2026-11')).toEqual([60_000]);
    } else if (october === 200) {
      expect(november).toBe(409);
      expect(await carried('2026-11')).toEqual([]);
    } else {
      // November first: the first month closed, with nothing before it; October, read before, refused.
      expect([october, november]).toEqual([409, 200]);
      expect(await carried('2026-11')).toEqual([0]);
      expect(await carried('2026-10')).toEqual([]);
    }
  });

  it('is closed with payroll:manage and payroll:read, both company-wide — either alone is not enough — and never another company’s', async () => {
    const c = await aCompany();
    const theirs = await aCompany();
    await c.day('2026-10-05');
    expect((await close(c.reader, '2026-10')).statusCode).toBe(403);
    // Closing answers the whole month: managing the pay without reading it is not enough either.
    expect((await close(c.managing, '2026-10')).statusCode).toBe(403);
    expect((await close(theirs.manager, '2026-10')).statusCode).toBe(200);
    // Their closing is theirs: this company's October is still open.
    expect((await call(c.reader, 'GET', '/payroll/2026-10')).json()).toMatchObject({ closedAt: null, closable: { ok: true } });
  });
});
