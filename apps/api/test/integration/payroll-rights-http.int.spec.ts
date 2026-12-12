import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, siteToday, UserRole, type IWorkerRate } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { CreateWorkerHandler } from '../../src/app/worker/application/commands/create-worker.handler';
import { UpdateWorkerHandler } from '../../src/app/worker/application/commands/update-worker.handler';
import { GetWorkerByIdHandler } from '../../src/app/worker/application/queries/get-worker-by-id.handler';
import { GetWorkerRateHistoryHandler } from '../../src/app/worker/application/queries/get-worker-rate-history.handler';
import { GetWorkerRatesHandler } from '../../src/app/worker/application/queries/get-worker-rates.handler';
import { GetWorkersHandler } from '../../src/app/worker/application/queries/get-workers.handler';
import { WORKER_REPOSITORY_PORT } from '../../src/app/worker/domain/ports/worker-repository.port';
import { WorkerRepository } from '../../src/app/worker/infrastructure/repositories/worker.repository';
import { PayrollRatesController } from '../../src/app/worker/presentation/controllers/payroll-rates.controller';
import { WorkerController } from '../../src/app/worker/presentation/controllers/worker.controller';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-payroll-rights-spec-5e1a';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };

/**
 * A worker's rate is the pay's (docs/21), through HTTP with the real guards
 * and the real grant: read with `payroll:read` only — never the budget, even
 * on every worksite — never on the worker's record, and never from an access
 * on a list of worksites, whatever its profile says.
 */
describe('the rates are the pay’s, through HTTP', () => {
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
      controllers: [WorkerController, PayrollRatesController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: WORKER_REPOSITORY_PORT, useValue: new WorkerRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        CreateWorkerHandler,
        UpdateWorkerHandler,
        GetWorkersHandler,
        GetWorkerByIdHandler,
        GetWorkerRateHistoryHandler,
        GetWorkerRatesHandler,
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

  /** A company: the budget on every worksite without the pay, the pay, and the pay on a list as a row could say. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const token = (id: string) => jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    // Written straight in the table: the access service would refuse the list one — the grant must drop it all the same.
    const holding = async (index: number, permissions: Permission[], allWorksites: boolean) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites, ...(allWorksites ? {} : { worksites: { create: [{ organizationId, worksiteId: site.id }] } }) },
      });
      h.access.changed();
      return { id: account.id, token: await token(account.id) };
    };
    const budget = await holding(1, [Permission.BUDGET_READ, Permission.WORKSITE_READ], true);
    const pay = await holding(2, [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE], true);
    const payOnAList = await holding(3, [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE, Permission.WORKSITE_READ], false);
    const worker = (name: string, hourlyRate: bigint | null, extra: object = {}) =>
      h.base.worker.create({ data: { organizationId, name, hourlyRate, ...extra } });
    return { organizationId, budget, pay, payOnAList, worker };
  }

  const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
  const send = (token: string, method: 'POST' | 'PATCH', url: string, payload: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload });

  it('gives every rate, active or not, by name, to payroll:read only — never to the budget everywhere, nor to the pay on a list', async () => {
    const c = await aCompany();
    const zied = await c.worker('Zied', 18_500n);
    const amel = await c.worker('Amel', null, { active: false });
    await c.worker('Gone', 9_000n, { deletedAt: new Date() });
    const theirs = await aCompany();
    await theirs.worker('Autre', 30_000n);

    const read = await get(c.pay.token, '/payroll/rates');
    expect(read.statusCode).toBe(200);
    expect(read.json() as IWorkerRate[]).toEqual([
      { workerId: amel.id, hourlyRate: null, payBasis: null, rate: null },
      // A file with an hourly rate alone (written before the basis): by the hour, as the file reads it.
      { workerId: zied.id, hourlyRate: 18_500, payBasis: 'hour', rate: 18_500 },
    ]);
    for (const caller of [c.budget, c.payOnAList]) {
      expect((await get(caller.token, '/payroll/rates')).statusCode).toBe(403);
      expect((await get(caller.token, `/workers/${zied.id}/rate-history`)).statusCode).toBe(403);
    }
    expect((await get(c.pay.token, `/workers/${zied.id}/rate-history`)).statusCode).toBe(200);
  });

  describe('the pay on the file (docs/21)', () => {
    const MONTHLY = { payBasis: 'month', rate: 1_200_000, reason: 'passage au mois' };

    it('pays by the month from a day, with its reason — shown with payroll:read only, the history kept', async () => {
      const c = await aCompany();
      const zied = await c.worker('Zied', 18_500n, { payBasis: 'hour', rate: 18_500n });

      const changed = await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, { pay: MONTHLY });
      expect(changed.statusCode).toBe(200);
      expect(changed.json()).toMatchObject({ payBasis: 'month', rate: 1_200_000 });
      expect(changed.json()).not.toHaveProperty('hourlyRate');
      expect(await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).toMatchObject({ payBasis: 'month', rate: 1_200_000n, hourlyRate: null });
      expect(await h.base.workerRateChange.findFirstOrThrow({ where: { workerId: zied.id }, orderBy: { createdAt: 'desc' } })).toMatchObject({
        scope: 'worker',
        payMode: 'month',
        previousRate: 18_500n,
        rate: 1_200_000n,
        reason: 'passage au mois',
        changedById: c.pay.id,
      });

      // worker:read without the pay: the record, never the pay — not even « to set ».
      for (const read of [await get(c.budget.token, `/workers/${zied.id}`), await get(c.payOnAList.token, `/workers/${zied.id}`)]) {
        expect(read.statusCode).toBe(200);
        expect(read.json()).not.toHaveProperty('payBasis');
        expect(read.json()).not.toHaveProperty('rate');
      }
      expect((await get(c.pay.token, '/workers')).json().items[0]).toMatchObject({ payBasis: 'month', rate: 1_200_000 });
      expect((await get(c.pay.token, '/payroll/rates')).json()).toEqual([{ workerId: zied.id, hourlyRate: null, payBasis: 'month', rate: 1_200_000 }]);
    });

    it('refuses a pay the screen would refuse, and lets nobody but payroll:manage on the company send one', async () => {
      const c = await aCompany();
      const zied = await c.worker('Zied', 18_500n, { payBasis: 'hour', rate: 18_500n });
      const refused = async (payload: object, field: string, code?: string) => {
        const answer = await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, payload);
        expect(answer.statusCode, JSON.stringify(payload)).toBe(400);
        const { errors } = answer.json() as Refusal;
        expect(errors.map((e) => e.field)).toContain(field);
        if (code) {
          expect(errors).toContainEqual(expect.objectContaining({ field, code }));
        }
      };
      await refused({ pay: { ...MONTHLY, reason: undefined } }, 'pay.reason', 'payroll.errors.reasonRequired');
      // A day that does not exist, or written otherwise, before any comparison
      // with today: refused by the body's rules, which name the nested object.
      for (const effectiveFrom of ['2999-02-30', '2999-2-01', '2999-02-01T00:00:00Z']) {
        await refused({ pay: { ...MONTHLY, effectiveFrom } }, 'pay.effectiveFrom');
      }
      await refused({ pay: { ...MONTHLY, effectiveFrom: '2020-01-01' } }, 'pay.effectiveFrom');
      await refused({ pay: { ...MONTHLY, rate: 0 } }, 'pay.rate');
      await refused({ pay: { ...MONTHLY, payBasis: 'week' } }, 'pay.payBasis');

      for (const caller of [c.budget, c.payOnAList]) {
        expect((await send(caller.token, 'PATCH', `/workers/${zied.id}`, { pay: MONTHLY })).statusCode).toBe(403);
      }
      expect(await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).toMatchObject({ payBasis: 'hour', rate: 18_500n });

      // Paid by the month or the day: an hourly rate from an old client is refused, not taken.
      await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, { pay: MONTHLY });
      await refused({ hourlyRate: 20_000 }, 'hourlyRate', 'payroll.errors.hourlyRateOnMonthly');
    });

    it('keeps the salary in force on the file and the assignments until a raise dated later comes due', async () => {
      const c = await aCompany();
      const zied = await c.worker('Zied', null, { payBasis: 'month', rate: 1_200_000n });
      const raise = await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, { pay: { payBasis: 'month', rate: 1_400_000, effectiveFrom: '2999-02-01', reason: 'augmentation' } });
      expect(raise.statusCode).toBe(200);
      expect(raise.json()).toMatchObject({ payBasis: 'month', rate: 1_200_000 });
      expect(await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).toMatchObject({ rate: 1_200_000n });
      expect(await h.base.workerRateChange.findFirstOrThrow({ where: { workerId: zied.id } })).toMatchObject({ rate: 1_400_000n, effectiveFrom: new Date('2999-02-01T00:00:00Z') });
      expect((await get(c.pay.token, '/payroll/rates')).json()).toEqual([{ workerId: zied.id, hourlyRate: null, payBasis: 'month', rate: 1_200_000 }]);

      // Its day comes (written back to today here): the file reads it from the history.
      await h.base.workerRateChange.updateMany({ where: { workerId: zied.id }, data: { effectiveFrom: new Date(`${siteToday(new Date())}T00:00:00Z`) } });
      expect((await get(c.pay.token, `/workers/${zied.id}`)).json()).toMatchObject({ payBasis: 'month', rate: 1_400_000 });
      expect((await get(c.pay.token, '/payroll/rates')).json()).toEqual([{ workerId: zied.id, hourlyRate: null, payBasis: 'month', rate: 1_400_000 }]);
    });

    it('refuses a null hourly rate: the pay and the history unchanged', async () => {
      const c = await aCompany();
      const zied = await c.worker('Zied', null, { payBasis: 'month', rate: 1_200_000n });
      for (const [method, url, payload] of [
        ['PATCH', `/workers/${zied.id}`, { hourlyRate: null }],
        ['POST', '/workers', { name: 'Amel', hourlyRate: null }],
      ] as const) {
        const answer = await send(c.pay.token, method, url, payload);
        expect(answer.statusCode, method).toBe(400);
        expect((answer.json() as Refusal).errors.map((e) => e.field)).toContain('hourlyRate');
      }
      expect(await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).toMatchObject({ payBasis: 'month', rate: 1_200_000n });
      expect(await h.base.workerRateChange.count({ where: { workerId: zied.id } })).toBe(0);
      expect(await h.base.worker.count({ where: { organizationId: c.organizationId, name: 'Amel' } })).toBe(0);
    });

    it('never changes the basis of a worker assigned another way', async () => {
      const c = await aCompany();
      const zied = await c.worker('Zied', 18_500n, { payBasis: 'hour', rate: 18_500n });
      const site = await h.base.worksite.findFirstOrThrow({ where: { organizationId: c.organizationId } });
      await h.base.worksiteWorker.create({ data: { organizationId: c.organizationId, worksiteId: site.id, workerId: zied.id, payMode: 'hour', rate: 18_500n } });

      const answer = await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, { pay: MONTHLY });
      expect(answer.statusCode).toBe(400);
      expect((answer.json() as Refusal).errors).toContainEqual(expect.objectContaining({ field: 'pay.payBasis', code: 'payroll.errors.monthlyWorkerMode' }));
      expect(await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).toMatchObject({ payBasis: 'hour' });
      // The rate changes, the basis stays: nothing in the way.
      expect((await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, { pay: { payBasis: 'hour', rate: 20_000, reason: 'ancienneté' } })).statusCode).toBe(200);
    });

    it('starts a file by the month, and its history with it', async () => {
      const c = await aCompany();
      const created = await send(c.pay.token, 'POST', '/workers', { name: 'Amel', pay: { payBasis: 'month', rate: 1_300_000 } });
      expect(created.statusCode).toBe(201);
      const { id } = created.json() as { id: string };
      expect(await h.base.workerRateChange.findFirstOrThrow({ where: { workerId: id } })).toMatchObject({ payMode: 'month', previousRate: null, rate: 1_300_000n });
      expect((await send(c.pay.token, 'POST', '/workers', { name: 'Both', hourlyRate: 1_000, pay: { payBasis: 'hour', rate: 1_000 } })).statusCode).toBe(400);
    });
  });

  it('never shows another company’s workers in the rates — either way', async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const ours = await mine.worker('Zied', 18_500n);
    const other = await theirs.worker('Autre', 30_000n);
    const read = async (c: Awaited<ReturnType<typeof aCompany>>) => ((await get(c.pay.token, '/payroll/rates')).json() as IWorkerRate[]).map((rate) => rate.workerId);

    expect(await read(mine)).toEqual([ours.id]);
    expect(await read(theirs)).toEqual([other.id]);
    // Nor its history, by its id: another company's worker is nobody here.
    expect((await get(mine.pay.token, `/workers/${other.id}/rate-history`)).statusCode).toBe(404);
  });

  it('never puts the rate on the worker’s record, whoever reads it', async () => {
    const c = await aCompany();
    const zied = await c.worker('Zied', 18_500n);
    for (const caller of [c.budget, c.pay]) {
      const one = await get(caller.token, `/workers/${zied.id}`);
      expect(one.statusCode).toBe(200);
      expect(one.json()).not.toHaveProperty('hourlyRate');
      const list = (await get(caller.token, '/workers')).json() as { items: object[] };
      expect(list.items.length).toBeGreaterThan(0);
      for (const item of list.items) {
        expect(item).not.toHaveProperty('hourlyRate');
      }
    }
  });

  it('refuses an hourly rate out of bounds with a 400 rateInvalid — never the base\'s refusal', async () => {
    const c = await aCompany();
    const zied = await c.worker('Zied', 18_500n);
    for (const [method, url] of [['PATCH', `/workers/${zied.id}`], ['POST', '/workers']] as const) {
      const refused = await send(c.pay.token, method, url, { name: 'Zied', hourlyRate: 1_000_000_001 });
      expect(refused.statusCode).toBe(400);
      expect((refused.json() as Refusal).errors).toEqual([expect.objectContaining({ field: 'hourlyRate', code: 'payroll.errors.rateInvalid' })]);
    }
    expect(Number((await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).hourlyRate)).toBe(18_500);
  });

  it('shows no pay for a file whose old rate is out of bounds, and lets its first change clear it', async () => {
    const c = await aCompany();
    const above = await c.worker('Haut', 2_000_000_000n);
    await h.base.workerRateChange.create({
      data: { organizationId: c.organizationId, workerId: above.id, scope: 'worker', payMode: 'hour', rate: 2_000_000_000n, effectiveFrom: new Date('2026-01-01T00:00:00Z') },
    });

    expect(((await get(c.pay.token, '/payroll/rates')).json() as IWorkerRate[]).find((rate) => rate.workerId === above.id)).toEqual({ workerId: above.id, hourlyRate: null, payBasis: null, rate: null });
    const file = (await get(c.pay.token, `/workers/${above.id}`)).json() as Record<string, unknown>;
    expect(file).not.toHaveProperty('payBasis');
    expect(file.rate).toBeNull();

    // Its pay is to set again (docs/21): any change of the file writes the old rate away.
    expect((await send(c.pay.token, 'PATCH', `/workers/${above.id}`, { qualification: 'Maçon' })).statusCode).toBe(200);
    expect(await h.base.worker.findUniqueOrThrow({ where: { id: above.id } })).toMatchObject({ hourlyRate: null, payBasis: null, rate: null });
  });

  it('lets payroll:manage set a rate, and refuses the budget everywhere or the pay on a list — 403 rateNeedsPayroll', async () => {
    const c = await aCompany();
    const zied = await c.worker('Zied', 18_500n);
    for (const caller of [c.budget, c.payOnAList]) {
      const refused = await send(caller.token, 'PATCH', `/workers/${zied.id}`, { hourlyRate: 20_000 });
      expect(refused.statusCode).toBe(403);
      // On a list, the guard refuses first: `worker:manage` is dropped there too.
      if (caller === c.budget) {
        expect((refused.json() as Refusal).errors.map((error) => error.code)).toEqual(['form.errors.rateNeedsPayroll']);
      }
      expect((await send(caller.token, 'POST', '/workers', { name: 'Nour', hourlyRate: 12_000 })).statusCode).toBe(403);
    }
    expect(Number((await h.base.worker.findUniqueOrThrow({ where: { id: zied.id } })).hourlyRate)).toBe(18_500);

    expect((await send(c.pay.token, 'PATCH', `/workers/${zied.id}`, { hourlyRate: 20_000 })).statusCode).toBe(200);
    const rates = (await get(c.pay.token, '/payroll/rates')).json() as IWorkerRate[];
    expect(rates.find((rate) => rate.workerId === zied.id)?.hourlyRate).toBe(20_000);
    // The record without a rate stays the workers’ own.
    expect((await send(c.budget.token, 'PATCH', `/workers/${zied.id}`, { qualification: 'Maçon' })).statusCode).toBe(200);
  });
});
