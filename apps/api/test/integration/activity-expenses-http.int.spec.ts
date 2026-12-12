import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExpensePaidFrom, ExpenseType, Permission, UserRole, type IActivityPage, type ICreateExpense, type IExpense } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { CancelExpenseHandler, RecordExpenseHandler } from '../../src/app/expense/application/expense.handlers';
import { NewExpense } from '../../src/app/expense/domain/expense';
import { EXPENSE_PORT } from '../../src/app/expense/domain/expense.port';
import { ExpenseRepository } from '../../src/app/expense/infrastructure/expense.repository';
import { ExpenseController } from '../../src/app/expense/presentation/expense.controller';
import { FILE_STORE } from '../../src/app/files/domain/file.ports';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { buildTenantPrismaClient } from '../../src/app/shared/prisma/tenant-prisma.client';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness, ROUNDS, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-activity-expenses-spec-5b17';
const ISSUER = 'chantia-identity';

/** An expense recorded or cancelled tells the feed, in its own transaction (docs/26 §2): its type and task, never an amount, never an advance. */
describe('expenses in the activity feed, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  /** The feed's reads, counted: every query the read runs, names included. */
  let reads = 0;
  const counted = (h.base as PrismaClient).$extends({
    query: {
      $allOperations({ args, query }) {
        reads += 1;
        return query(args);
      },
    },
  });
  const feedPrisma = buildTenantPrismaClient(counted as unknown as PrismaClient, h.tenant, { enabled: true });

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [ExpenseController, ActivityController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: EXPENSE_PORT, useValue: new ExpenseRepository(h.prisma) },
        { provide: FILE_STORE, useValue: { findForWorksite: async () => null, signedLink: async () => null } },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(feedPrisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(feedPrisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        RecordExpenseHandler,
        CancelExpenseHandler,
        GetWorksiteActivityHandler,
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

  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const FUEL: ICreateExpense = { type: ExpenseType.FUEL, amount: 350_500, spentOn: '2026-12-05', paidFrom: ExpensePaidFrom.WORKSITE_CASH, label: 'Gasoil station Zaghouan', supplier: 'Station Agil' };

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const task = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, level: 'task', label: 'Terrassement', sortOrder: 1 } });
    const token = (id: string, role: UserRole) => jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return { id: account.id, token: await token(account.id, UserRole.FOREMAN) };
    };
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    // The whole team sees the feed (docs/26 §1); only expense:read opens the expense.
    const looker = await holding(1, [Permission.WORKSITE_READ]);
    const reader = await holding(2, [Permission.WORKSITE_READ, Permission.EXPENSE_READ]);
    return { organizationId, worksite, task, admin, looker, reader };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;
  const feed = async (c: Company, token: string, limit = 50) => (await call(token, 'GET', `/worksites/${c.worksite.id}/activity?limit=${limit}`)).json() as IActivityPage;
  const expensesIn = async (c: Company, token = c.admin.token) => (await feed(c, token)).items.filter((item) => item.kind.startsWith('expense.'));

  it('tells the feed an expense: its type and its task, by whom — never its amount, label, supplier or a receipt', async () => {
    const c = await aCompany();
    const recorded = await call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, { ...FUEL, taskId: c.task.id });
    expect(recorded.statusCode).toBe(201);
    const expense = recorded.json() as IExpense;

    for (const viewer of [c.looker, c.reader]) {
      const items = await expensesIn(c, viewer.token);
      expect(items).toEqual([
        expect.objectContaining({
          kind: 'expense.recorded',
          params: { type: ExpenseType.FUEL },
          task: { id: c.task.id, label: 'Terrassement' },
          actor: expect.objectContaining({ id: c.admin.id }),
          subjectLabel: null,
          // The link, under expense:read only.
          subjectId: viewer === c.reader ? expense.id : null,
        }),
      ]);
      expect(saidIn(items)).not.toMatch(/350|Gasoil|Agil|amount/);
    }
  });

  it('never tells an advance — pay stays out of the feed', async () => {
    const c = await aCompany();
    const worker = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Sami Ayari' } });
    const advance = NewExpense.create({
      id: randomUUID(),
      organizationId: c.organizationId,
      worksiteId: c.worksite.id,
      recordedBy: { id: c.admin.id, label: 'Admin' },
      data: { type: ExpenseType.ADVANCE, amount: 50_000, spentOn: '2026-12-05', paidFrom: ExpensePaidFrom.COMPANY, workerId: worker.id },
    });
    const kept = await h.as(c.organizationId, () => new ExpenseRepository(h.prisma).record(advance));
    await h.as(c.organizationId, () => new ExpenseRepository(h.prisma).cancel(kept.id, { id: c.admin.id, label: 'Admin' }, 'Erreur', new Date()));
    expect(await h.base.activityEvent.count({ where: { worksiteId: c.worksite.id } })).toBe(0);
  });

  it('writes one line for an expense sent again under its key — even twice at once', async () => {
    const c = await aCompany();
    const once = { ...FUEL, clientId: randomUUID() };
    expect((await call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, once)).statusCode).toBe(201);
    expect((await call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, once)).statusCode).toBe(200);
    expect(await expensesIn(c)).toHaveLength(1);
    for (let round = 0; round < ROUNDS; round += 1) {
      const twice = { ...FUEL, clientId: randomUUID() };
      const replies = await atOnce([() => call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, twice), () => call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, twice)]);
      expect(replies.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0)).sort()).toEqual([200, 201]);
    }
    expect(await expensesIn(c)).toHaveLength(1 + ROUNDS);
  });

  it('tells a cancelling once — a second one, or two at once, adds nothing', async () => {
    const c = await aCompany();
    const expense = (await call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, FUEL)).json() as IExpense;
    const both = await atOnce([
      () => call(c.admin.token, 'POST', `/expenses/${expense.id}/cancel`, { reason: 'Saisie en double' }),
      () => call(c.admin.token, 'POST', `/expenses/${expense.id}/cancel`, { reason: 'Saisie en double' }),
    ]);
    expect(both.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0)).sort()).toEqual([200, 409]);
    expect((await call(c.admin.token, 'POST', `/expenses/${expense.id}/cancel`, { reason: 'Encore' })).statusCode).toBe(409);
    const items = await expensesIn(c, c.reader.token);
    expect(items.map((item) => item.kind)).toEqual(['expense.cancelled', 'expense.recorded']);
    expect(items[0]).toMatchObject({ params: { type: ExpenseType.FUEL }, subjectId: expense.id, actor: expect.objectContaining({ id: c.admin.id }) });
    expect(JSON.stringify(items)).not.toMatch(/double|Encore|reason/i);
  });

  it('reads thirty expenses’ lines, and their authors’ names, at the cost of one', async () => {
    const cost = async (count: number) => {
      const c = await aCompany();
      for (let i = 0; i < count; i += 1) {
        await call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/expenses`, { ...FUEL, taskId: c.task.id });
      }
      reads = 0;
      const page = await feed(c, c.reader.token);
      expect(page.items.filter((item) => item.actor !== null)).toHaveLength(count);
      return reads;
    };
    expect(await cost(30)).toBe(await cost(1));
  });
});
