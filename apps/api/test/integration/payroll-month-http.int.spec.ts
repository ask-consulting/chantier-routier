import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { monthOf, Permission, UserRole, type IPayrollMonth, type IPayStatement } from '@chantia/shared';
import { PAYROLL_HANDLERS } from '../../src/app/payroll/application/payroll.handlers';
import { PAYROLL_PORT } from '../../src/app/payroll/domain/payroll.port';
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
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-payroll-month-spec-7c3d';
const ISSUER = 'chantia-identity';

/**
 * The month's pay (docs/21), through HTTP with the real guards, the real grant
 * and the tenant filter: `payroll:read` on every worksite only — never the
 * budget, even everywhere — and never another company's days.
 */
describe('the month’s pay, through HTTP', () => {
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
      // Both on `payroll`: the static `rates` must win over `:month`.
      controllers: [PayrollController, PayrollRatesController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: WORKER_REPOSITORY_PORT, useValue: new WorkerRepository(h.prisma) },
        { provide: PAYROLL_PORT, useValue: new PayrollRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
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
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with a worksite, a worker, and callers: the budget everywhere, the pay, the pay on a list as a row could say. */
  async function aCompany(name = 'Zied') {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const token = (id: string) => jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[], allWorksites: boolean) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites, ...(allWorksites ? {} : { worksites: { create: [{ organizationId, worksiteId: site.id }] } }) },
      });
      h.access.changed();
      return token(account.id);
    };
    const budget = await holding(1, [Permission.BUDGET_READ, Permission.WORKSITE_READ, Permission.TIMESHEET_READ], true);
    const pay = await holding(2, [Permission.PAYROLL_READ], true);
    const payOnAList = await holding(3, [Permission.PAYROLL_READ, Permission.WORKSITE_READ], false);
    const worker = await h.base.worker.create({ data: { organizationId, name, hourlyRate: 5_000n } });
    const day = (date: string, extra: object = {}) =>
      h.base.timesheet.create({
        data: { organizationId, worksiteId: site.id, workerId: worker.id, date: new Date(`${date}T00:00:00Z`), hoursWorked: 8, present: true, payMode: 'day', rate: 40_000n, validatedAt: new Date(), ...extra },
      });
    return { organizationId, site, worker, day, budget, pay, payOnAList };
  }

  const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });

  it('gives the month to payroll:read, at the frozen rates, the days not validated or at no rate counted apart', async () => {
    const c = await aCompany();
    await c.day('2026-11-03');
    await c.day('2026-11-04', { validatedAt: null });
    await c.day('2026-11-05', { payMode: 'hour', rate: null });
    // Out of the month.
    await c.day('2026-10-31');
    // The file's rate changed since: the frozen one still pays.
    await h.base.worker.update({ where: { id: c.worker.id }, data: { hourlyRate: 99_000n } });

    const read = await get(c.pay, '/payroll/2026-11');
    expect(read.statusCode).toBe(200);
    const month = read.json() as IPayrollMonth;
    expect(month).toMatchObject({ month: '2026-11', closedAt: null });
    expect(month.lines).toHaveLength(1);
    expect(month.lines[0]).toMatchObject({ workerId: c.worker.id, presentDays: 2, gross: 40_000, unvalidatedDays: 1, unratedDays: 1 });

    const statement = await get(c.pay, `/payroll/2026-11/workers/${c.worker.id}`);
    expect(statement.statusCode).toBe(200);
    // Validated first, then the days waiting for the foreman.
    expect((statement.json() as IPayStatement).lines.map((line) => [line.rate, line.validated, line.amount])).toEqual([
      [40_000, true, 40_000],
      [null, true, 0],
      [40_000, false, 40_000],
    ]);
    // The rates still answer on their own route.
    expect((await get(c.pay, '/payroll/rates')).statusCode).toBe(200);
  });

  it('refuses the budget on every worksite, and the pay on a list — 403 on the month and on a statement', async () => {
    const c = await aCompany();
    await c.day('2026-11-03');
    for (const caller of [c.budget, c.payOnAList]) {
      expect((await get(caller, '/payroll/2026-11')).statusCode).toBe(403);
      expect((await get(caller, `/payroll/2026-11/workers/${c.worker.id}`)).statusCode).toBe(403);
    }
  });

  it('never counts another company’s days, and answers 404 for its worker', async () => {
    const mine = await aCompany('Zied');
    const theirs = await aCompany('Autre');
    await mine.day('2026-11-03');
    await theirs.day('2026-11-03');
    await theirs.day('2026-11-04');

    const month = (await get(mine.pay, '/payroll/2026-11')).json() as IPayrollMonth;
    expect(month.lines.map((line) => line.workerId)).toEqual([mine.worker.id]);
    expect((await get(mine.pay, `/payroll/2026-11/workers/${theirs.worker.id}`)).statusCode).toBe(404);
  });

  it('pays a lump sum whole in the month its lowest task is done — never a parent’s, never a task not done', async () => {
    const c = await aCompany();
    const task = (label: string, extra: object = {}) =>
      h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.site.id, level: 'task', label, sortOrder: 1, ...extra } });
    const done = await task('Bordures');
    const open = await task('Caniveaux');
    const parent = await task('Lot 2');
    await task('Sous-tâche', { parentId: parent.id });
    for (const [line, rate] of [[done, 300_000n], [open, 200_000n], [parent, 900_000n]] as const) {
      await h.base.taskWorker.create({ data: { organizationId: c.organizationId, worksiteTaskId: line.id, workerId: c.worker.id, payMode: 'task', rate } });
    }
    // The site's month: the trigger dates the task done now, so its lump sum falls in this month.
    const month = monthOf(new Date());
    // Both on the 1st — never a day still to come, whatever day the suite runs — the second on another worksite.
    const elsewhere = await h.base.worksite.create({ data: { organizationId: c.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Villa', status: 'in_progress' } });
    await c.day(`${month}-01`, { taskId: done.id, payMode: 'task', rate: 300_000n });
    await c.day(`${month}-01`, { worksiteId: elsewhere.id, taskId: open.id, payMode: 'task', rate: 200_000n });
    // Done now: the trigger dates them — the parent too, which pays nothing itself.
    await h.base.worksiteTask.updateMany({ where: { id: { in: [done.id, parent.id] } }, data: { progress: 100 } });

    const [line] = ((await get(c.pay, `/payroll/${month}`)).json() as IPayrollMonth).lines;
    expect(line).toMatchObject({ workerId: c.worker.id, gross: 0, lumpSums: 300_000, net: 300_000, pendingLumpSumTasks: 1 });
    const statement = (await get(c.pay, `/payroll/${month}/workers/${c.worker.id}`)).json() as IPayStatement;
    expect(statement.lumpSums.map((lump) => [lump.taskLabel, lump.amount])).toEqual([['Bordures', 300_000]]);
  });

  it('takes each worker’s advances of the month off their net — cancelled ones, other months and those with no worker apart', async () => {
    const c = await aCompany();
    const nour = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Nour' } });
    await c.day('2026-11-03');
    const advance = (workerId: string | null, date: string, amount: bigint, extra: object = {}) =>
      h.base.expense.create({
        data: { organizationId: c.organizationId, worksiteId: c.site.id, type: 'advance', amount, date: new Date(`${date}T00:00:00Z`), paidFrom: 'worksite_cash', workerId, recordedByLabel: 'Karim', ...extra },
      });
    await advance(c.worker.id, '2026-11-01', 10_000n);
    await advance(c.worker.id, '2026-11-30', 50_000n);
    await advance(c.worker.id, '2026-11-15', 99_000n, { cancelledAt: new Date() });
    await advance(c.worker.id, '2026-12-01', 77_000n);
    await advance(c.worker.id, '2026-10-31', 66_000n);
    await advance(nour.id, '2026-11-10', 25_000n);
    await advance(null, '2026-11-12', 30_000n);

    const month = (await get(c.pay, '/payroll/2026-11')).json() as IPayrollMonth;
    expect(month.unassignedAdvances).toBe(30_000);
    expect(month.lines.map(({ workerName, gross, advances, net, owedNext }) => ({ workerName, gross, advances, net, owedNext }))).toEqual([
      // Given an advance, no day in the month: a line all the same.
      { workerName: 'Nour', gross: 0, advances: 25_000, net: 0, owedNext: 25_000 },
      // 1 and 30 November, as days of the calendar; neither the cancelled one nor those of October and December.
      { workerName: 'Zied', gross: 40_000, advances: 60_000, net: 0, owedNext: 20_000 },
    ]);
    const statement = (await get(c.pay, `/payroll/2026-11/workers/${nour.id}`)).json() as IPayStatement;
    expect(statement.advances).toEqual([{ expenseId: expect.any(String), date: '2026-11-10', amount: 25_000, givenByLabel: 'Karim', worksiteName: 'RN7' }]);
  });

  it('refuses a month malformed or not begun: 400 invalidMonth', async () => {
    const c = await aCompany();
    for (const month of ['2026-13', '2999-01']) {
      const refused = await get(c.pay, `/payroll/${month}`);
      expect(refused.statusCode).toBe(400);
      expect((refused.json() as { errors: { code: string }[] }).errors.map((error) => error.code)).toEqual(['payroll.errors.invalidMonth']);
    }
  });
});
