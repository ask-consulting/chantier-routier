import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COST_ERRORS, CostPost, ExternalRole, FigureAlertKind, moneyKeysIn, Permission, siteToday, UserRole, type ITaskFinance, type IWorksiteCosts, type IWorksiteFigures, type IWorksiteFinanceSummary, type IWorksiteFinances } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteCostsHandler } from '../../src/app/worksite/application/queries/get-worksite-costs.handler';
import { WORKSITE_REPOSITORY_PORT } from '../../src/app/worksite/domain/ports/worksite-repository.port';
import { WorksiteController } from '../../src/app/worksite/presentation/controllers/worksite.controller';
import { WorksiteRepository } from '../../src/app/worksite/infrastructure/repositories/worksite.repository';
import { COST_REPORT_HANDLERS } from '../../src/app/cost-report/application/cost-figures.handlers';
import { COST_FIGURES_PORT } from '../../src/app/cost-report/domain/cost-figures.port';
import { COST_FINANCES_PORT } from '../../src/app/cost-report/domain/cost-finances.port';
import { CostFinancesRepository } from '../../src/app/cost-report/infrastructure/cost-finances.repository';
import { TASK_BUDGET_HANDLERS } from '../../src/app/cost-report/application/task-budget.handlers';
import { CostFiguresRepository } from '../../src/app/cost-report/infrastructure/cost-figures.repository';
import { CostReportController } from '../../src/app/cost-report/presentation/cost-report.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-cost-figures-spec-5e1b';
const ISSUER = 'chantia-identity';

/**
 * The figures of a worksite through HTTP (docs/20): the real guards, the real
 * repository through the tenant filter. No amount in a real response, with
 * every source holding money; a block only for the right that opens it.
 */
describe('the figures of a worksite, through HTTP', () => {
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
      controllers: [CostReportController, WorksiteController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: COST_FIGURES_PORT, useValue: new CostFiguresRepository(h.prisma) },
        { provide: COST_FINANCES_PORT, useValue: new CostFinancesRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...COST_REPORT_HANDLERS,
        { provide: WORKSITE_REPOSITORY_PORT, useValue: new WorksiteRepository(h.prisma) },
        GetWorksiteCostsHandler,
        ...TASK_BUDGET_HANDLERS,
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

  /**
   * A company whose first worksite holds money everywhere: a plan with a late
   * line and a missed control, 42 t of gravel received at a price for 35 t
   * needed, a day worked on no task and not validated, an expense on no task.
   */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = () =>
      h.base.worksite.create({
        data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-01-01T00:00:00Z'), totalBudget: 900_000_000n },
      });
    const [first, second] = [await site(), await site()];
    const userId = accounts[0]!.id;
    const task = (label: string, over: Record<string, unknown>) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId: first.id, level: 'task', sortOrder: 1, label, ...over } });
    const base = await task('Couche de base', { plannedStart: new Date('2026-01-05T00:00:00Z'), plannedEnd: new Date('2026-02-01T00:00:00Z'), progress: 40 });
    await task('Essai de plaque', { isControl: true, plannedStart: new Date('2026-02-01T00:00:00Z'), plannedEnd: new Date('2026-02-02T00:00:00Z') });
    const gravel = await h.base.catalogMaterial.findFirstOrThrow({ where: { unit: 't' }, select: { id: true, unit: true } });
    await h.base.taskMaterial.create({ data: { organizationId, worksiteTaskId: base.id, catalogMaterialId: gravel.id, quantity: 35, unitPrice: 45_000n } });
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Carrière' } });
    const order = await h.base.purchaseOrder.create({
      data: {
        organizationId,
        worksiteId: first.id,
        supplierId: supplier.id,
        year: 2026,
        number: Math.floor(Math.random() * 1_000_000_000),
        orderedOn: new Date('2026-01-10T00:00:00Z'),
        createdById: userId,
        lines: { create: [{ organizationId, position: 1, catalogMaterialId: gravel.id, unit: gravel.unit, quantity: 50, unitPrice: 45_000n, lineTotal: 2_250_000n }] },
      },
      include: { lines: true },
    });
    for (const quantity of ['30', '12']) {
      await h.base.delivery.create({
        data: {
          organizationId,
          worksiteId: first.id,
          purchaseOrderId: order.id,
          deliveredOn: new Date('2026-01-15T00:00:00Z'),
          receivedById: userId,
          lines: { create: [{ organizationId, purchaseOrderLineId: order.lines[0]!.id, quantity }] },
        },
      });
    }
    const worker = await h.base.worker.create({ data: { organizationId, name: 'Ali' } });
    await h.base.timesheet.create({
      data: { organizationId, worksiteId: first.id, workerId: worker.id, date: new Date('2026-01-20T00:00:00Z'), hoursWorked: 8, present: true, payMode: 'day', rate: 60_000n },
    });
    await h.base.expense.create({
      data: { organizationId, worksiteId: first.id, type: 'other', amount: 12_000n, date: new Date('2026-01-20T00:00:00Z'), paidFrom: 'worksite_cash', label: 'Divers', recordedById: userId } as never,
    });
    // What does not count as a gap: a validated day on a task, an expense on a task, a cancelled one.
    await h.base.timesheet.create({
      data: {
        organizationId,
        worksiteId: first.id,
        workerId: worker.id,
        taskId: base.id,
        date: new Date('2026-01-21T00:00:00Z'),
        hoursWorked: 8,
        present: true,
        payMode: 'day',
        rate: 60_000n,
        validatedAt: new Date('2026-01-22T00:00:00Z'),
      },
    });
    const expense = (over: Record<string, unknown>) =>
      h.base.expense.create({
        data: { organizationId, worksiteId: first.id, type: 'other', amount: 12_000n, date: new Date('2026-01-20T00:00:00Z'), paidFrom: 'worksite_cash', label: 'Divers', recordedById: userId, ...over } as never,
      });
    await expense({ taskId: base.id });
    await expense({ cancelledAt: new Date('2026-01-21T00:00:00Z'), cancelReason: 'Doublon' });

    const token = (id: string, role: UserRole) =>
      jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return token(account.id, UserRole.WORKER);
    };
    return {
      organizationId,
      first,
      second,
      token,
      gravelId: gravel.id,
      baseTaskId: base.id,
      admin: await token(userId, UserRole.ADMIN),
      reader: await holding(1, []),
      // Purchases of the worksite; and the materials catalogue alone, which opens nothing here.
      buyer: await holding(3, [Permission.PURCHASE_READ]),
      storekeeper: await holding(2, [Permission.MATERIAL_READ]),
      // Money, and nothing of the plan.
      treasurer: await holding(4, [Permission.BUDGET_READ]),
    };
  }

  /** A worker who reads worksites A and B, and holds `money` on B alone. */
  async function split(c: Awaited<ReturnType<typeof aCompany>>, money: Permission[]) {
    const [account] = await h.base.user.findMany({ where: { organizationId: c.organizationId, role: UserRole.WORKER }, take: 1 });
    const profile = (permissions: Permission[]) =>
      h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
    await h.base.userAccess.deleteMany({ where: { userId: account!.id } });
    for (const [permissions, worksiteId] of [
      [[Permission.WORKSITE_READ], c.first.id],
      [[Permission.WORKSITE_READ, ...money], c.second.id],
    ] as const) {
      await h.base.userAccess.create({
        data: {
          organizationId: c.organizationId,
          userId: account!.id,
          profileId: (await profile([...permissions])).id,
          allWorksites: false,
          worksites: { create: [{ organizationId: c.organizationId, worksiteId }] },
        },
      });
    }
    h.access.changed();
    return c.token(account!.id, UserRole.WORKER);
  }

  /** An outside party, named on the first worksite — never on « every worksite » — whose recorded profile holds these. */
  async function outsideParty(c: Awaited<ReturnType<typeof aCompany>>, permissions: Permission[]) {
    const outside = await h.as(c.organizationId, () =>
      h.users.save(
        User.create({
          id: randomUUID(),
          organizationId: c.organizationId,
          email: `${randomUUID().slice(0, 8)}@ext.int.test`,
          passwordHash: 'scrypt$test',
          firstName: 'Maître',
          lastName: 'Ouvrage',
          role: UserRole.WORKER,
          active: true,
          joinedAt: new Date(),
          externalRole: ExternalRole.OWNER,
        }),
      ),
    );
    const profile = await h.base.accessProfile.create({
      data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] },
    });
    await h.base.userAccess.create({
      data: { organizationId: c.organizationId, userId: outside.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } },
    });
    h.access.changed();
    return c.token(outside.id, UserRole.WORKER);
  }

  const put = (token: string, taskId: string, payload: unknown) =>
    app.inject({ method: 'PUT', url: `/worksite-tasks/${taskId}/budget`, headers: { authorization: `Bearer ${token}` }, payload: payload as object });
  const budget = (over: Partial<Record<CostPost, number | null>>, version: number) => ({
    posts: { labor: null, materials: null, equipment: null, subcontracting: null, other: null, ...over },
    version,
  });
  const get = (token: string, worksiteId: string, read = 'figures') =>
    app.inject({ method: 'GET', url: `/worksites/${worksiteId}/${read}`, headers: { authorization: `Bearer ${token}` } });

  it('holds no amount in a full response, with money in every source', async () => {
    const c = await aCompany();
    const response = await get(c.admin, c.first.id);
    expect(response.statusCode).toBe(200);
    const figures = response.json() as IWorksiteFigures;
    expect(figures.plan).toBeDefined();
    expect(figures.materials).toBeDefined();
    expect(moneyKeysIn(figures)).toEqual([]);
    // Not a name only: no amount of the sources appears as a value either.
    for (const amount of ['900000000', '45000', '2250000', '60000', '12000']) {
      expect(saidIn(response.body)).not.toContain(amount);
    }
  });

  it('gives the plan to whoever reads the worksite, the materials to purchase:read only — absent, not empty, without it', async () => {
    const c = await aCompany();
    const keys = async (token: string) => Object.keys((await get(token, c.first.id)).json() as object).sort();
    expect(await keys(c.reader)).toEqual(['asOf', 'gaps', 'plan', 'worksiteId']);
    expect(await keys(c.storekeeper)).toEqual(['asOf', 'gaps', 'plan', 'worksiteId']);
    expect(await keys(c.buyer)).toEqual(['asOf', 'gaps', 'materials', 'plan', 'worksiteId']);
    expect(await keys(c.admin)).toEqual(['asOf', 'gaps', 'materials', 'plan', 'worksiteId']);
  });

  it('says nothing to an outside party of what the company has left to enter', async () => {
    const c = await aCompany();
    const response = await get(await outsideParty(c, []), c.first.id);
    expect(response.statusCode).toBe(200);
    expect(Object.keys(response.json() as object).sort()).toEqual(['asOf', 'plan', 'worksiteId']);
  });

  it('says what is late, what control is missing, what is overconsumed, and what was not entered', async () => {
    const c = await aCompany();
    const figures = (await get(c.admin, c.first.id)).json() as IWorksiteFigures;
    expect(figures.gaps).toEqual({ unvalidatedDays: 1, unassignedDays: 1, unassignedExpenses: 1 });
    expect(figures.plan!.alerts.map((alert) => alert.kind).sort()).toEqual([FigureAlertKind.CONTROL_MISSING, FigureAlertKind.LATE, FigureAlertKind.LATE]);
    expect(figures.materials!.materials).toEqual([
      expect.objectContaining({ materialId: c.gravelId, received: 42, needed: 35, comparable: true, overconsumed: true }),
    ]);
    expect(figures.materials!.alerts).toEqual([{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: c.gravelId, label: null }]);
  });

  it('forecasts a line from its first fact, not from its planned start — the worksite’s end and its late alert with it (docs/33 §3.3)', async () => {
    const c = await aCompany();
    const ago = (days: number) => new Date(Date.parse(`${siteToday(new Date())}T00:00:00Z`) - days * 86_400_000);
    const dayOf = (date: Date) => date.toISOString().slice(0, 10);
    // Planned from 30 days ago to 10 days on; at 50 %, 31 days in: 62 days from its planned start.
    const line = await h.base.worksiteTask.create({
      data: { organizationId: c.organizationId, worksiteId: c.second.id, level: 'task', sortOrder: 1, label: 'Enrobé', progress: 50, plannedStart: ago(30), plannedEnd: ago(-10) },
    });
    const planOf = async () => ((await get(c.admin, c.second.id)).json() as IWorksiteFigures).plan!;
    const before = await planOf();
    expect([before.forecastEnd, before.alerts.map((alert) => alert.kind)]).toEqual([dayOf(ago(-31)), [FigureAlertKind.LATE]]);

    // Really started 4 days ago: 5 days for 50 %, so 10 from there.
    const worker = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Hedi' } });
    await h.base.timesheet.create({
      data: { organizationId: c.organizationId, worksiteId: c.second.id, workerId: worker.id, taskId: line.id, date: ago(4), hoursWorked: 8, present: true, payMode: 'day', rate: 50_000n },
    });
    const after = await planOf();
    expect([after.forecastEnd, after.alerts]).toEqual([dayOf(ago(-5)), []]);
    expect(after.tasks).toEqual([{ ...before.tasks[0], forecastEnd: dayOf(ago(-5)) }]);
  });

  it('counts twelve workers left unvalidated on one date as one date to validate — and twelve worker-days on no task', async () => {
    const c = await aCompany();
    const worksite = await h.base.worksite.findUniqueOrThrow({ where: { id: c.first.id }, select: { organizationId: true } });
    for (let index = 0; index < 12; index += 1) {
      const worker = await h.base.worker.create({ data: { organizationId: worksite.organizationId, name: `Ouvrier ${index}` } });
      await h.base.timesheet.create({
        data: { organizationId: worksite.organizationId, worksiteId: c.first.id, workerId: worker.id, date: new Date('2026-01-25T00:00:00Z'), hoursWorked: 8, present: true, payMode: 'day', rate: 50_000n },
      });
    }
    const figures = (await get(c.reader, c.first.id)).json() as IWorksiteFigures;
    // The seed's unvalidated date, and this one.
    expect(figures.gaps).toEqual({ unvalidatedDays: 2, unassignedDays: 13, unassignedExpenses: 1 });
  });

  it('answers another company’s worksite, or one out of scope, exactly as nothing', async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const missing = randomUUID();
    const nothing = await get(mine.admin, missing);
    expect(nothing.statusCode).toBe(404);
    for (const [token, id] of [
      [mine.admin, theirs.first.id],
      [mine.reader, mine.second.id],
    ] as const) {
      const seen = await get(token, id);
      expect(seen.statusCode).toBe(404);
      expect(seen.body.replace(id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
    }
  });

  describe('the finances', () => {
    it('counts each source in its post, to date — committed apart, the cancelled expense out', async () => {
      const c = await aCompany();
      const response = await get(c.treasurer, c.first.id, 'finances');
      expect(response.statusCode).toBe(200);
      const finances = response.json() as IWorksiteFinances;
      const post = (name: CostPost) => finances.posts.find((one) => one.post === name)!;
      // Two days at 60 000; two expenses of 12 000 (the cancelled one out); 42 t received at 45 000.
      expect(post(CostPost.LABOR).costToDate).toBe(120_000);
      expect(post(CostPost.OTHER).costToDate).toBe(24_000);
      expect(post(CostPost.MATERIALS)).toMatchObject({ costToDate: 1_890_000, committed: 8 * 45_000 });
      expect(finances).toMatchObject({ costToDate: 2_034_000, budget: 900_000_000, variance: 900_000_000 - 2_034_000, producedValue: null, contractAmount: null });
      expect(finances.gaps).toMatchObject({ unvalidatedDays: 1, unassignedDays: 1, unassignedExpenses: 1, unratedDays: 0 });
    });

    it('refuses one without budget:read on the worksite — 403 — and is nothing out of scope', async () => {
      const c = await aCompany();
      for (const token of [c.reader, c.buyer, c.storekeeper]) {
        expect((await get(token, c.first.id, 'finances')).statusCode).toBe(403);
      }
      expect((await get(c.treasurer, c.second.id, 'finances')).statusCode).toBe(404);
      const theirs = await aCompany();
      expect((await get(c.admin, theirs.first.id, 'finances')).statusCode).toBe(404);
    });

    it('refuses budget:read held on another worksite only: 403 on this one', async () => {
      const c = await aCompany();
      // Reads worksite A; holds the money of worksite B alone.
      const token = await split(c, [Permission.BUDGET_READ]);
      expect((await get(token, c.first.id, 'finances')).statusCode).toBe(403);
      expect((await get(token, c.second.id, 'finances')).statusCode).toBe(200);
    });

    it('refuses an outside party whose recorded profile holds budget:read — 403', async () => {
      const c = await aCompany();
      const token = await outsideParty(c, [Permission.BUDGET_READ]);
      // It reads the worksite — so the refusal is the money's, not the scope's.
      expect((await get(token, c.first.id)).statusCode).toBe(200);
      expect((await get(token, c.first.id, 'finances')).statusCode).toBe(403);
      // The direction view too: no list, not even an empty one.
      expect((await app.inject({ method: 'GET', url: '/finances/worksites', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(403);
    });

    it('answers a worksite unknown, out of scope, or another company’s with the same 404', async () => {
      const mine = await aCompany();
      const theirs = await aCompany();
      const missing = randomUUID();
      const nothing = await get(mine.treasurer, missing, 'finances');
      expect(nothing.statusCode).toBe(404);
      for (const [token, id] of [
        [mine.admin, theirs.first.id],
        [mine.treasurer, mine.second.id],
      ] as const) {
        const seen = await get(token, id, 'finances');
        expect(seen.statusCode).toBe(404);
        expect(seen.body.replace(id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
      }
    });

    it('keeps the money out of the figures for the same caller', async () => {
      const c = await aCompany();
      expect(moneyKeysIn((await get(c.treasurer, c.first.id)).json())).toEqual([]);
    });
  });

  describe('the budget by task', () => {
    it('enters a budget on the version read, refuses a stale one with 409, and makes the worksite’s budget their sum', async () => {
      const c = await aCompany();
      const first = await put(c.admin, c.baseTaskId, budget({ labor: 500_000, materials: 1_575_000 }, 0));
      expect(first.statusCode).toBe(200);
      // The task's budget leaves its materials out; its materials post still shows them.
      expect(first.json()).toMatchObject({ taskId: c.baseTaskId, budget: 500_000, version: 1 });
      // Somebody else saved meanwhile: the version read is stale.
      const stale = await put(c.admin, c.baseTaskId, budget({ labor: 1 }, 0));
      expect(stale.statusCode).toBe(409);
      expect(JSON.stringify(stale.json())).toContain(COST_ERRORS.budgetChanged);
      expect((await put(c.admin, c.baseTaskId, budget({ labor: 600_000, materials: 1_575_000 }, 1))).json()).toMatchObject({ budget: 600_000, version: 2 });
      // And a stale version on an existing budget: refused, nothing written.
      expect((await put(c.admin, c.baseTaskId, budget({ labor: 1 }, 1))).statusCode).toBe(409);

      const finances = (await get(c.treasurer, c.first.id, 'finances')).json() as IWorksiteFinances;
      // No longer the single 900 000 000: the tasks' sum, post by post.
      expect(finances.budget).toBe(2_175_000);
      expect(finances.posts.find((line) => line.post === CostPost.LABOR)!.budget).toBe(600_000);
    });

    it('lists the lines: the task with its own days, the unassigned line with the worksite’s materials', async () => {
      const c = await aCompany();
      const response = await get(c.treasurer, c.first.id, 'finances/tasks');
      expect(response.statusCode).toBe(200);
      const lines = response.json() as ITaskFinance[];
      const base = lines.find((line) => line.taskId === c.baseTaskId)!;
      expect(base.posts.find((line) => line.post === CostPost.LABOR)!.costToDate).toBe(60_000);
      expect(base.posts.find((line) => line.post === CostPost.MATERIALS)!.costToDate).toBe(0);
      const rest = lines.at(-1)!;
      expect(rest).toMatchObject({ taskId: null, label: null });
      expect(rest.posts.find((line) => line.post === CostPost.MATERIALS)!.costToDate).toBe(1_890_000);
      const finances = (await get(c.treasurer, c.first.id, 'finances')).json() as IWorksiteFinances;
      expect(lines.filter((line) => line.parentId === null).reduce((sum, line) => sum + line.costToDate, 0)).toBe(finances.costToDate);
    });

    it('refuses the lines without budget:read, and a budget without budget:manage — 403; another company’s task, 404', async () => {
      const c = await aCompany();
      expect((await get(c.reader, c.first.id, 'finances/tasks')).statusCode).toBe(403);
      expect((await put(c.treasurer, c.baseTaskId, budget({ labor: 1 }, 0))).statusCode).toBe(403);
      const theirs = await aCompany();
      expect((await put(c.admin, theirs.baseTaskId, budget({ labor: 1 }, 0))).statusCode).toBe(404);
      expect((await get(c.admin, theirs.first.id, 'finances/tasks')).statusCode).toBe(404);
      expect(await h.base.taskBudget.count({ where: { taskId: { in: [c.baseTaskId, theirs.baseTaskId] } } })).toBe(0);
    });

    it('refuses budget:manage held on another worksite only: 403 on this one’s task', async () => {
      const c = await aCompany();
      const token = await split(c, [Permission.BUDGET_MANAGE]);
      expect((await put(token, c.baseTaskId, budget({ labor: 1 }, 0))).statusCode).toBe(403);
      const theirs = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, level: 'task', sortOrder: 1, label: 'Bordures' } });
      expect((await put(token, theirs.id, budget({ labor: 1 }, 0))).statusCode).toBe(200);
      expect(await h.base.taskBudget.count({ where: { taskId: c.baseTaskId } })).toBe(0);
    });

    it('takes a budget on a lowest line only — 400 budgetOnParent — and keeps, and flags, one a line held before its children came', async () => {
      const c = await aCompany();
      expect((await put(c.admin, c.baseTaskId, budget({ labor: 70_000 }, 0))).statusCode).toBe(200);
      const child = await h.base.worksiteTask.create({
        data: { organizationId: c.organizationId, worksiteId: c.first.id, parentId: c.baseTaskId, level: 'task', sortOrder: 1, label: 'Réglage' },
      });
      const refused = await put(c.admin, c.baseTaskId, budget({ labor: 1 }, 1));
      expect(refused.statusCode).toBe(400);
      expect(JSON.stringify(refused.json())).toContain(COST_ERRORS.budgetOnParent);
      expect((await put(c.admin, child.id, budget({ labor: 30_000 }, 0))).statusCode).toBe(200);
      const lines = (await get(c.treasurer, c.first.id, 'finances/tasks')).json() as ITaskFinance[];
      expect(lines.find((line) => line.taskId === c.baseTaskId)).toMatchObject({ budget: 100_000, budgetOnParent: true });
      expect(lines.find((line) => line.taskId === child.id)).toMatchObject({ budget: 30_000, budgetOnParent: false });
      // Each budget counted once at the worksite.
      expect(((await get(c.treasurer, c.first.id, 'finances')).json() as IWorksiteFinances).budget).toBe(100_000);

      // Spread over the children, the parent's own is taken off: every post empty, at its version.
      const empty = budget({}, 1);
      expect((await put(c.admin, c.baseTaskId, empty)).statusCode).toBe(200);
      const after = (await get(c.treasurer, c.first.id, 'finances/tasks')).json() as ITaskFinance[];
      expect(after.find((line) => line.taskId === c.baseTaskId)).toMatchObject({ budget: 30_000, budgetOnParent: false });
      expect(((await get(c.treasurer, c.first.id, 'finances')).json() as IWorksiteFinances).budget).toBe(30_000);
      // At a version gone by: 409, as anywhere.
      expect((await put(c.admin, c.baseTaskId, budget({}, 1))).statusCode).toBe(409);
    });

    it('wants every post, each whole and not negative', async () => {
      const c = await aCompany();
      for (const payload of [
        { posts: { labor: 1 }, version: 0 },
        budget({ labor: -1 }, 0),
        budget({ labor: 1.5 }, 0),
        budget({ labor: 1 }, -1),
        { ...budget({}, 0), extra: true },
      ]) {
        expect((await put(c.admin, c.baseTaskId, payload)).statusCode).toBe(400);
      }
    });
  });

  describe('the direction view', () => {
    const direction = (token: string) => app.inject({ method: 'GET', url: '/finances/worksites', headers: { authorization: `Bearer ${token}` } });
    const ids = (response: { json(): unknown }) => (response.json() as IWorksiteFinanceSummary[]).map((line) => line.worksiteId).sort();

    it('gives a line per worksite in progress, with the very figures of its own finances — none of another company, none not in progress', async () => {
      const c = await aCompany();
      await aCompany();
      const done = await h.base.worksite.create({ data: { organizationId: c.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Fini', status: 'completed' } });
      const response = await direction(c.admin);
      expect(response.statusCode).toBe(200);
      expect(ids(response)).toEqual([c.first.id, c.second.id].sort());
      expect(ids(response)).not.toContain(done.id);
      for (const line of response.json() as IWorksiteFinanceSummary[]) {
        const own = (await get(c.admin, line.worksiteId, 'finances')).json() as IWorksiteFinances;
        const plan = ((await get(c.admin, line.worksiteId)).json() as IWorksiteFigures).plan!;
        expect(line).toMatchObject({ budget: own.budget, costToDate: own.costToDate, expectedMargin: own.expectedMargin, progress: plan.progress, plannedEnd: plan.plannedEnd, forecastEnd: plan.forecastEnd });
        expect(line.alertCount).toBe(own.alerts.length + plan.alerts.length);
      }
      const first = (response.json() as IWorksiteFinanceSummary[]).find((line) => line.worksiteId === c.first.id)!;
      expect(first).toMatchObject({ code: c.first.code, name: 'RN7', costToDate: 2_034_000, risk: FigureAlertKind.LATE });
    });

    it('forecasts a worksite read with others as on its own page: a fact written on another worksite starts no line', async () => {
      const c = await aCompany();
      const ago = (days: number) => new Date(Date.parse(`${siteToday(new Date())}T00:00:00Z`) - days * 86_400_000);
      const on = { organizationId: c.organizationId, worksiteId: c.second.id };
      const [worked, measured] = await Promise.all(
        ['Pointée', 'Mesurée'].map((label, index) =>
          h.base.worksiteTask.create({ data: { ...on, level: 'task', sortOrder: index + 1, label, progress: 50, plannedStart: ago(30), plannedEnd: ago(-10) } }),
        ),
      );
      const endOf = async () => {
        const line = ((await direction(c.admin)).json() as IWorksiteFinanceSummary[]).find((one) => one.worksiteId === c.second.id)!;
        const own = ((await get(c.admin, c.second.id)).json() as IWorksiteFigures).plan!;
        expect(line.forecastEnd).toBe(own.forecastEnd);
        return line.forecastEnd;
      };
      const planned = await endOf();

      // The first worksite's day and quantity, on the second's lines: earlier than anything of their own.
      const worker = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Hedi' } });
      const day = { organizationId: c.organizationId, workerId: worker.id, taskId: worked!.id, hoursWorked: 8, present: true, payMode: 'day' as const, rate: 50_000n };
      await h.base.timesheet.create({ data: { ...day, worksiteId: c.first.id, date: ago(60) } });
      const item = await h.base.contractItem.create({ data: { ...on, number: randomUUID().slice(0, 6), label: 'BB', unit: 't', unitPrice: 0n, contractQuantity: 10, position: 1 } });
      const share = await h.base.taskContractItem.create({ data: { organizationId: c.organizationId, taskId: measured!.id, contractItemId: item.id, plannedQuantity: 10 } });
      const entry = { organizationId: c.organizationId, taskContractItemId: share.id, quantity: 1, enteredById: randomUUID() };
      await h.base.quantityEntry.create({ data: { ...entry, worksiteId: c.first.id, doneOn: ago(60) } });
      expect(await endOf()).toBe(planned);

      // Their own, since: both lines move, read together or alone.
      await h.base.timesheet.create({ data: { ...day, worksiteId: c.second.id, date: ago(4) } });
      await h.base.quantityEntry.create({ data: { ...entry, worksiteId: c.second.id, doneOn: ago(4) } });
      expect(await endOf()).not.toBe(planned);
    });

    it('lists only the worksites where the caller reads the budget — empty for one who reads it nowhere', async () => {
      const c = await aCompany();
      expect(ids(await direction(c.treasurer))).toEqual([c.first.id]);
      for (const token of [c.reader, c.buyer, c.storekeeper]) {
        const response = await direction(token);
        expect([response.statusCode, response.json()]).toEqual([200, []]);
      }
      // Reads worksites A and B, holds the money of B alone: A is never listed, nor summed.
      expect(ids(await direction(await split(c, [Permission.BUDGET_READ])))).toEqual([c.second.id]);
    });

    it('wants both rights on the same worksite: the budget of one and the reading of another list neither', async () => {
      const c = await aCompany();
      const [account] = await h.base.user.findMany({ where: { organizationId: c.organizationId, role: UserRole.WORKER }, take: 1 });
      await h.base.userAccess.deleteMany({ where: { userId: account!.id } });
      for (const [permissions, worksiteId] of [
        [[Permission.BUDGET_READ], c.first.id],
        [[Permission.WORKSITE_READ], c.second.id],
      ] as const) {
        const profile = await h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [...permissions] } });
        await h.base.userAccess.create({
          data: { organizationId: c.organizationId, userId: account!.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId }] } },
        });
      }
      h.access.changed();
      const response = await direction(await c.token(account!.id, UserRole.WORKER));
      expect([response.statusCode, response.json()]).toEqual([200, []]);
    });
  });

  describe('the subcontracts in the cost (docs/35 §3.5)', () => {
    const at = (day: number) => new Date(`2026-02-0${day}T08:00:00Z`);
    const finances = async (token: string, worksiteId: string) => {
      const reply = await app.inject({ method: 'GET', url: `/worksites/${worksiteId}/finances`, headers: { authorization: `Bearer ${token}` } });
      expect(reply.statusCode).toBe(200);
      return reply.json() as IWorksiteFinances;
    };
    /** The other route: the worksite's own screen. */
    const askCosts = (token: string, worksiteId: string) => app.inject({ method: 'GET', url: `/worksites/${worksiteId}/costs`, headers: { authorization: `Bearer ${token}` } });
    const costs = async (token: string, worksiteId: string) => {
      const reply = await askCosts(token, worksiteId);
      expect(reply.statusCode).toBe(200);
      return reply.json() as IWorksiteCosts;
    };
    const figure = (read: IWorksiteFinances) => read.posts.find((one) => one.post === CostPost.SUBCONTRACTING)!;

    async function contracted(c: Awaited<ReturnType<typeof aCompany>>, worksiteId: string, amount: bigint, taskIds: string[] = []) {
      const { organizationId } = c;
      const supplier = await h.base.supplier.create({ data: { organizationId, name: `s-${randomUUID()}` } });
      return h.base.subcontract.create({
        data: {
          organizationId,
          worksiteId,
          supplierId: supplier.id,
          label: 'Bordures',
          amount,
          requestId: randomUUID(),
          requestDigest: 'd'.repeat(64),
          ...(taskIds.length > 0 ? { tasks: { create: taskIds.map((taskId) => ({ taskId })) } } : {}),
        },
      });
    }
    const stated = (contract: { id: string; organizationId: string; worksiteId: string }, percent: number, amount: bigint, receivedAt: Date) =>
      h.base.subcontractStatement.create({
        data: { organizationId: contract.organizationId, worksiteId: contract.worksiteId, subcontractId: contract.id, percent, amount, statedOn: new Date('2026-02-01T00:00:00Z'), requestId: randomUUID(), receivedAt },
      });
    const paid = async (c: Awaited<ReturnType<typeof aCompany>>, amount: bigint, subcontractId: string | null) =>
      h.base.expense.create({
        data: {
          organizationId: c.organizationId,
          worksiteId: c.first.id,
          type: 'subcontracting',
          amount,
          date: new Date('2026-02-01T00:00:00Z'),
          paidFrom: 'company',
          label: 'Acompte',
          recordedById: (await h.base.user.findFirstOrThrow({ where: { organizationId: c.organizationId, role: UserRole.ADMIN } })).id,
          recordedByLabel: 'Karim',
          subcontractId,
        },
      });

    it('counts a payment of no contract as before, one linked nowhere, and the last statement — the same on both routes', async () => {
      const c = await aCompany();
      await paid(c, 700_000n, null);
      const [before, beforeCosts, gaps] = [await finances(c.admin, c.first.id), await costs(c.admin, c.first.id), (await finances(c.admin, c.first.id)).gaps];
      expect(figure(before)).toMatchObject({ costToDate: 700_000, committed: 0 });

      // Paid ahead, nothing stated: no cost yet, the whole contract committed.
      const contract = await contracted(c, c.first.id, 8_000_000n, [c.baseTaskId]);
      await paid(c, 2_000_000n, contract.id);
      const ahead = await finances(c.admin, c.first.id);
      expect(figure(ahead)).toMatchObject({ costToDate: 700_000, committed: 8_000_000 });
      expect(ahead.gaps).toEqual(gaps);
      expect(await costs(c.admin, c.first.id)).toEqual(beforeCosts);

      // The last one received holds, lower though it is.
      await stated(contract, 50, 4_000_000n, at(1));
      await stated(contract, 40, 3_200_000n, at(2));
      const after = await finances(c.admin, c.first.id);
      expect(figure(after)).toMatchObject({ costToDate: 700_000 + 3_200_000, committed: 4_800_000 });
      expect(after.costToDate).toBe(before.costToDate + 3_200_000);
      const afterCosts = await costs(c.admin, c.first.id);
      expect(afterCosts.expensesCost).toBe(beforeCosts.expensesCost + 3_200_000);
      expect(afterCosts.actualCost).toBe(beforeCosts.actualCost + 3_200_000);
    });

    it('moves a payment linked afterwards from the paid to the certified', async () => {
      const c = await aCompany();
      const contract = await contracted(c, c.first.id, 8_000_000n);
      await stated(contract, 10, 800_000n, at(1));
      const payment = await paid(c, 2_000_000n, null);
      expect(figure(await finances(c.admin, c.first.id)).costToDate).toBe(2_800_000);
      await h.base.expense.update({ where: { id: payment.id }, data: { subcontractId: contract.id } });
      expect(figure(await finances(c.admin, c.first.id)).costToDate).toBe(800_000);
    });

    it('never counts another worksite’s contract or another company’s, read alone or with others', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const alone = await costs(c.admin, c.first.id);
      await stated(await contracted(c, c.second.id, 5_000_000n), 100, 5_000_000n, at(1));
      await stated(await contracted(b, b.first.id, 6_000_000n), 100, 6_000_000n, at(1));
      expect(figure(await finances(c.admin, c.first.id))).toMatchObject({ costToDate: 0, committed: 0 });
      // The worksite's own screen too, where each contract is in its own place.
      expect(await costs(c.admin, c.first.id)).toEqual(alone);
      expect((await costs(c.admin, c.second.id)).expensesCost).toBe(5_000_000);
      expect((await askCosts(c.admin, b.first.id)).statusCode).toBe(404);
      const lines = (await app.inject({ method: 'GET', url: '/finances/worksites', headers: { authorization: `Bearer ${c.admin}` } })).json() as IWorksiteFinanceSummary[];
      expect(lines.find((line) => line.worksiteId === c.second.id)!.costToDate).toBe(5_000_000);
      expect(lines.find((line) => line.worksiteId === c.first.id)!.costToDate).toBe((await finances(c.admin, c.first.id)).costToDate);
    });

    it('commits nothing more once the worksite is completed', async () => {
      const c = await aCompany();
      await stated(await contracted(c, c.first.id, 8_000_000n), 40, 3_200_000n, at(1));
      await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
      expect(figure(await finances(c.admin, c.first.id))).toMatchObject({ costToDate: 3_200_000, committed: 0 });
    });
  });
});
