import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAYROLL_ERRORS, PayBasis, Permission, SalaryChangeRule, UserRole, type IPayrollLine, type IPayrollMonth } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetPayrollMonthHandler, GetPayrollMonthQuery, PAYROLL_HANDLERS } from '../../src/app/payroll/application/payroll.handlers';
import { PAYROLL_PORT } from '../../src/app/payroll/domain/payroll.port';
import { PayrollRepository } from '../../src/app/payroll/infrastructure/payroll.repository';
import { PayrollController } from '../../src/app/payroll/presentation/payroll.controller';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { TenantPrismaClient } from '../../src/app/shared/prisma/tenant-prisma.client';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-payroll-monthly-spec-7c2d';
const ISSUER = 'chantia-identity';
// November 2026 starts on a Sunday: 25 working days. 2 600 DT a month: 100 DT a 26th.
const SALARY = 2_600_000n;
const at = (date: string) => new Date(`${date}T00:00:00Z`);

/**
 * The month of a worker paid by the month (docs/21, step C1), through HTTP
 * with the real guards and Postgres: the salary whether pointed or not, from
 * the day it starts to the last day paid, less the days withheld — and a
 * closed month read again with the rule frozen with it.
 */
describe('the month of a worker paid by the month, through HTTP', () => {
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
      controllers: [PayrollController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: PAYROLL_PORT, useValue: new PayrollRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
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

  /** A company with a worksite and who manages its pay. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }]);
    const account = accounts[1]!;
    const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE] } });
    await h.base.userAccess.deleteMany({ where: { userId: account.id } });
    await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
    h.access.changed();
    const token = await jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const site = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });

    /** A worker whose file pays by the month from `from`, with its history line — as the file writes it. */
    const monthly = async (name: string, from: string, before?: { payMode: 'day' | 'hour'; rate: bigint; from: string }) => {
      const worker = await h.base.worker.create({ data: { organizationId, name, payBasis: 'month', rate: SALARY } });
      if (before) {
        await h.base.workerRateChange.create({ data: { organizationId, workerId: worker.id, scope: 'worker', payMode: before.payMode, rate: before.rate, effectiveFrom: at(before.from) } });
      }
      await h.base.workerRateChange.create({ data: { organizationId, workerId: worker.id, scope: 'worker', payMode: 'month', rate: SALARY, effectiveFrom: at(from) } });
      return worker;
    };
    const day = (workerId: string, date: string, data: object) =>
      h.base.timesheet.create({ data: { organizationId, worksiteId: site.id, workerId, date: at(date), hoursWorked: 0, present: false, validatedAt: new Date(), ...data } });
    const rule = (salaryChangeRule: SalaryChangeRule) =>
      h.base.payrollSettings.upsert({ where: { organizationId }, create: { organizationId, salaryChangeRule }, update: { salaryChangeRule } });
    const month = async (value: string) => {
      const reply = await app.inject({ method: 'GET', url: `/payroll/${value}`, headers: { authorization: `Bearer ${token}` } });
      expect(reply.statusCode).toBe(200);
      return reply.json() as IPayrollMonth;
    };
    const close = (value: string) => app.inject({ method: 'POST', url: `/payroll/${value}/close`, headers: { authorization: `Bearer ${token}` } });
    /** A later change of the file's way of paying, as the file writes it. */
    const changed = (workerId: string, payMode: 'day' | 'month', from: string, minute = 0) =>
      h.base.workerRateChange.create({
        data: { organizationId, workerId, scope: 'worker', payMode, rate: payMode === 'month' ? SALARY : 90_000n, effectiveFrom: at(from), createdAt: new Date(Date.now() + minute * 60_000) },
      });
    const statement = (value: string, workerId: string) => app.inject({ method: 'GET', url: `/payroll/${value}/workers/${workerId}`, headers: { authorization: `Bearer ${token}` } });
    return { organizationId, site, monthly, day, rule, month, close, changed, statement };
  }

  const lineOf = (month: IPayrollMonth, workerId: string): IPayrollLine | undefined => month.lines.find((line) => line.workerId === workerId);

  it('pays the salary with no day on the roll call, from the day it starts — hired, or paid by the month, within the month', async () => {
    const c = await aCompany();
    const all = await c.monthly('Amel', '2026-01-01');
    const hired = await c.monthly('Bilel', '2026-11-16');
    const switched = await c.monthly('Chokri', '2026-11-16', { payMode: 'day', rate: 100_000n, from: '2026-01-01' });
    await c.day(switched.id, '2026-11-02', { present: true, hoursWorked: 8, payMode: 'day', rate: 100_000n });

    const november = await c.month('2026-11');
    expect(lineOf(november, all.id)).toMatchObject({ gross: 2_600_000, net: 2_600_000, payBasis: PayBasis.MONTH, presentDays: 0 });
    // From Monday the 16th: 13 working days of 26.
    expect(lineOf(november, hired.id)).toMatchObject({ gross: 1_300_000, payBasis: PayBasis.MONTH });
    // And the day worked by the day before it, at its frozen rate.
    expect(lineOf(november, switched.id)).toMatchObject({ gross: 1_300_000 + 100_000, presentDays: 1 });
    // Before the month they start: nothing, no line.
    expect(lineOf(await c.month('2026-10'), hired.id)).toBeUndefined();
  });

  it('pays until the day the worker was deleted, and nothing in the months after', async () => {
    const c = await aCompany();
    const gone = await c.monthly('Dalila', '2026-01-01');
    // Deleted on Saturday the 14th, at noon in Tunis: 12 working days of 26.
    await h.base.worker.update({ where: { id: gone.id }, data: { deletedAt: new Date('2026-11-14T11:00:00Z') } });

    expect(lineOf(await c.month('2026-11'), gone.id)).toMatchObject({ gross: 1_200_000 });
    expect(lineOf(await c.month('2026-12'), gone.id)).toBeUndefined();
  });

  it('withholds a validated day unpaid only, says the absences with no reason, and counts what a « Present » took off', async () => {
    const c = await aCompany();
    const worker = await c.monthly('Emna', '2026-01-01');
    await c.day(worker.id, '2026-11-03', { absence: 'unjustified', absencePart: 'full' });
    await c.day(worker.id, '2026-11-04', { absence: 'unpaid_leave', absencePart: 'full', validatedAt: null });
    await c.day(worker.id, '2026-11-05', {});
    await c.day(worker.id, '2026-11-06', { absence: 'paid_leave', absencePart: 'full' });
    const present = await c.day(worker.id, '2026-11-09', { present: true, hoursWorked: 8, payMode: 'month', rate: SALARY });
    await h.base.timesheetCorrection.create({
      data: {
        organizationId: c.organizationId,
        timesheetId: present.id,
        correctedById: randomUUID(),
        correctedByLabel: 'x',
        previousPresent: false,
        previousHours: 0,
        previousAbsence: 'unjustified',
        previousAbsencePart: 'full',
        present: true,
        hours: 8,
        reason: 'attendance.reasons.presentOnAbsence',
      },
    });

    // The 3rd withheld (100 DT); the 4th not validated: nothing yet, and it is said; the 5th says nothing, the 6th is paid.
    expect(lineOf(await c.month('2026-11'), worker.id)).toMatchObject({ gross: 2_500_000, untypedAbsences: 1, absencesRemovedByPresence: 1, presentDays: 1, unvalidatedDays: 1 });
  });

  it('does not close the month while an absence is not validated, whatever its kind — then closes it once it is', async () => {
    const c = await aCompany();
    const worker = await c.monthly('Kmar', '2026-01-01');
    await c.day(worker.id, '2026-10-06', { absence: 'unpaid_leave', absencePart: 'full', validatedAt: null });
    await c.day(worker.id, '2026-10-07', { absence: 'paid_leave', absencePart: 'full', validatedAt: null });
    await c.day(worker.id, '2026-10-08', { validatedAt: null });
    const open = await c.month('2026-10');
    expect(lineOf(open, worker.id)).toMatchObject({ gross: 2_600_000, unvalidatedDays: 3 });
    expect(open.closable).toEqual({ ok: false, reason: 'daysPending' });
    const refused = await c.close('2026-10');
    expect([refused.statusCode, refused.body.includes(PAYROLL_ERRORS.notReady)]).toEqual([409, true]);
    expect(await h.base.payrollMonth.count({ where: { organizationId: c.organizationId } })).toBe(0);

    await h.base.timesheet.updateMany({ where: { workerId: worker.id }, data: { validatedAt: new Date() } });
    const closed = await c.close('2026-10');
    expect(closed.statusCode).toBe(200);
    expect(lineOf(closed.json() as IPayrollMonth, worker.id)).toMatchObject({ gross: 2_500_000, unvalidatedDays: 0 });
  });

  it('keeps two companies apart: the rule of one never acts on the other, nor is its worker found', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const [mine, theirs] = [await a.monthly('Lotfi', '2026-01-01'), await b.monthly('Lotfi', '2026-01-01')];
    for (const [c, worker] of [[a, mine], [b, theirs]] as const) {
      await h.base.workerRateChange.create({ data: { organizationId: c.organizationId, workerId: worker.id, scope: 'worker', payMode: 'month', rate: 3_900_000n, effectiveFrom: at('2026-11-16') } });
    }
    await b.rule(SalaryChangeRule.WHOLE_MONTH);
    // Half the month at each salary, where no rule is set; the new one, whole, at the other.
    expect((await a.month('2026-11')).lines.map(({ workerId, gross }) => [workerId, gross])).toEqual([[mine.id, 3_300_000]]);
    expect((await b.month('2026-11')).lines.map(({ workerId, gross }) => [workerId, gross])).toEqual([[theirs.id, 3_900_000]]);
    expect([(await a.statement('2026-11', mine.id)).statusCode, (await a.statement('2026-11', theirs.id)).statusCode]).toEqual([200, 404]);
  });

  it('works out the example of the pull request: 1 000 DT, a paid leave, an unpaid one, a half day unjustified, an absence taken off', async () => {
    const c = await aCompany();
    const worker = await c.monthly('Ghada', '2026-01-01');
    await h.base.worker.update({ where: { id: worker.id }, data: { rate: 1_000_000n } });
    await h.base.workerRateChange.updateMany({ where: { workerId: worker.id }, data: { rate: 1_000_000n } });
    const worked = { present: true, payMode: 'month', rate: 1_000_000n };
    await c.day(worker.id, '2026-11-03', { absence: 'paid_leave', absencePart: 'full' });
    await c.day(worker.id, '2026-11-04', { absence: 'unpaid_leave', absencePart: 'full' });
    await c.day(worker.id, '2026-11-05', { ...worked, hoursWorked: 4, absence: 'unjustified', absencePart: 'half' });
    const present = await c.day(worker.id, '2026-11-09', { ...worked, hoursWorked: 8 });
    await h.base.timesheetCorrection.create({
      data: { organizationId: c.organizationId, timesheetId: present.id, correctedById: randomUUID(), correctedByLabel: 'x', previousPresent: false, previousHours: 0, previousAbsence: 'unjustified', previousAbsencePart: 'full', present: true, hours: 8, reason: 'attendance.reasons.presentOnAbsence' },
    });

    // 1.5 days of 26 withheld: 57.6923 DT, rounded to the millime.
    expect(lineOf(await c.month('2026-11'), worker.id)).toMatchObject({ gross: 942_308, net: 942_308, presentDays: 2, untypedAbsences: 0, absencesRemovedByPresence: 1 });
  });

  it.each([SalaryChangeRule.PRORATA, SalaryChangeRule.WHOLE_MONTH])('pays each day once, the way the file paid that day, when it changed and came back within the month — %s', async (rule) => {
    const c = await aCompany();
    await c.rule(rule);
    // By the day by mistake, put right the same day: the salary, whole.
    const mistaken = await c.monthly('Habib', '2026-01-01');
    await c.changed(mistaken.id, 'day', '2026-11-10', 1);
    await c.changed(mistaken.id, 'month', '2026-11-10', 2);
    await c.day(mistaken.id, '2026-11-10', { present: true, hoursWorked: 8, payMode: 'day', rate: 90_000n });
    // By the day for a week: 19 working days of 26, and the day worked in it.
    const back = await c.monthly('Ines', '2026-01-01');
    await c.changed(back.id, 'day', '2026-11-09', 1);
    await c.changed(back.id, 'month', '2026-11-16', 2);
    await c.day(back.id, '2026-11-10', { present: true, hoursWorked: 8, payMode: 'day', rate: 90_000n });

    const november = await c.month('2026-11');
    expect(lineOf(november, mistaken.id)?.gross).toBe(2_600_000);
    expect(lineOf(november, back.id)?.gross).toBe(1_900_000 + 90_000);
  });

  it.each([SalaryChangeRule.PRORATA, SalaryChangeRule.WHOLE_MONTH])('pays no regularization of closed months by the month, the day, then the month again — %s', async (rule) => {
    const c = await aCompany();
    await c.rule(rule);
    const worker = await c.monthly('Jalel', '2026-01-01');
    await c.changed(worker.id, 'day', '2026-09-01', 1);
    await c.changed(worker.id, 'month', '2026-10-01', 2);
    await c.day(worker.id, '2026-09-02', { present: true, hoursWorked: 8, payMode: 'day', rate: 90_000n });
    const paid: (number | undefined)[] = [];
    for (const value of ['2026-08', '2026-09', '2026-10']) {
      const closed = await c.close(value);
      expect([value, closed.statusCode]).toEqual([value, 200]);
      paid.push(lineOf(closed.json() as IPayrollMonth, worker.id)?.gross);
    }
    expect(paid).toEqual([2_600_000, 90_000, 2_600_000]);
    expect(lineOf(await c.month('2026-11'), worker.id)).toMatchObject({ gross: 2_600_000, regularization: 0, net: 2_600_000 });
  });

  it('reads a closed month again with the rule frozen with it — changing the company’s rule since shows no gap', async () => {
    const c = await aCompany();
    const worker = await c.monthly('Faten', '2026-01-01');
    // A raise from Monday the 16th: `wholeMonth` pays 3 900 DT; `prorata`, 3 300 DT.
    await h.base.workerRateChange.create({ data: { organizationId: c.organizationId, workerId: worker.id, scope: 'worker', payMode: 'month', rate: 3_900_000n, effectiveFrom: at('2026-11-16') } });
    await c.rule(SalaryChangeRule.WHOLE_MONTH);
    expect(lineOf(await c.month('2026-11'), worker.id)?.gross).toBe(3_900_000);
    expect((await c.close('2026-11')).statusCode).toBe(200);
    const frozen = await h.base.payrollMonth.findFirstOrThrow({ where: { organizationId: c.organizationId, month: '2026-11' } });
    expect(frozen.salaryChangeRule).toBe(SalaryChangeRule.WHOLE_MONTH);

    await c.rule(SalaryChangeRule.PRORATA);
    expect(lineOf(await c.month('2026-11'), worker.id)?.gross).toBe(3_900_000);
    // The month after pays no regularization of it: worked out with the rule it was closed with.
    expect(lineOf(await c.month('2026-12'), worker.id)).toMatchObject({ regularization: 0, gross: 3_900_000 });
  });

  it('reads the month in the same number of queries, however many are paid by the month', async () => {
    let steps = 0;
    const counted = h.prisma.$extends({
      query: {
        async $allOperations({ args, query }) {
          steps += 1;
          return query(args);
        },
      },
    }) as unknown as TenantPrismaClient;
    const reading = async (workers: number) => {
      const c = await aCompany();
      for (let index = 0; index < workers; index += 1) {
        await c.monthly(`Ouvrier ${index}`, '2026-01-01');
      }
      steps = 0;
      const month = await h.as(c.organizationId, () => new GetPayrollMonthHandler(new PayrollRepository(counted), { names: async () => [] }).execute(new GetPayrollMonthQuery('2026-11')));
      expect(month.lines).toHaveLength(workers);
      return steps;
    };

    const one = await reading(1);
    expect(await reading(12)).toBe(one);
    expect(one).toBeLessThanOrEqual(10);
  });
});
