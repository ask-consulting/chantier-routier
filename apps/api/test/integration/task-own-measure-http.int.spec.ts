import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, PLAN_EDIT_ERRORS, UserRole, type IContractItem, type ILinearView, type ITaskContractItem } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import {
  GetContractItemsHandler,
  GetLinearViewHandler,
  GetTaskContractItemsHandler,
  RecordQuantityHandler,
  SetTaskContractItemsHandler,
  SetTaskOwnMeasureHandler,
  UpdateContractItemHandler,
} from '../../src/app/contract/application/contract.handlers';
import { CONTRACT_PORT } from '../../src/app/contract/domain/contract.port';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import { ContractController } from '../../src/app/contract/presentation/contract.controller';
import { CostFinancesRepository } from '../../src/app/cost-report/infrastructure/cost-finances.repository';
import { MeasurementRepository } from '../../src/app/measurement/infrastructure/measurement.repository';
import { PlanProposalRepository } from '../../src/app/planning/infrastructure/repositories/plan-proposal.repository';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-own-measure-spec-5a3d';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };

/**
 * A task's own quantity (docs/27, step 3), through HTTP with the real guards,
 * the tenant filter and Postgres: given under the planning's right, recorded
 * on as any share, refused where the task is measured otherwise — and never
 * seen by the schedule, a statement, the cost, the linear view, an import or a
 * proposed planning.
 */
describe('a task’s own quantity, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const contract = new ContractRepository(h.prisma);

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [ContractController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: CONTRACT_PORT, useValue: contract },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        SetTaskOwnMeasureHandler,
        SetTaskContractItemsHandler,
        GetTaskContractItemsHandler,
        GetContractItemsHandler,
        UpdateContractItemHandler,
        GetLinearViewHandler,
        RecordQuantityHandler,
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

  /**
   * A company with a worksite: a task with nothing measured, one linked to an
   * item of the schedule, a control, a parent, one marked done; a planner of
   * that worksite only, a holder of the schedule who does not plan; another
   * worksite.
   */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    let order = 0;
    const task = (label: string, over: { worksiteId?: string; isControl?: boolean; parentId?: string } = {}) => {
      order += 1;
      return h.base.worksiteTask.create({
        data: { organizationId, worksiteId: over.worksiteId ?? first.id, level: over.parentId ? 'subtask' : 'task', label, sortOrder: order, isControl: over.isControl ?? false, parentId: over.parentId },
      });
    };
    const tasks = {
      plain: await task('Pose de clôture'),
      linked: await task('Couche de base'),
      control: await task('Essai de plaque', { isControl: true }),
      parent: await task('Assainissement'),
      done: await task('Repli du chantier'),
      elsewhere: await task('Signalisation', { worksiteId: second.id }),
    };
    await task('Buses Ø600', { parentId: tasks.parent.id });
    const item = await h.base.contractItem.create({
      data: { organizationId, worksiteId: first.id, number: 'A-1', label: 'Couche de base en TV 0/20', unit: 'm3', unitPrice: 42_000n, contractQuantity: 1000, position: 1 },
    });
    await h.base.taskContractItem.create({ data: { organizationId, taskId: tasks.linked.id, contractItemId: item.id, plannedQuantity: 1000 } });
    await h.base.taskCompletion.create({ data: { id: randomUUID(), organizationId, worksiteId: first.id, taskId: tasks.done.id, kind: 'done', byId: accounts[0]!.id, byLabel: 'Amel B.' } });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    return {
      organizationId,
      first,
      second,
      tasks,
      item,
      admin: accounts[0]!.id,
      planner: await holding(1, [Permission.WORKSITE_MANAGE, Permission.QUANTITY_RECORD]),
      scheduler: await holding(2, [Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE]),
    };
  }

  const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const measure = (token: string, taskId: string, payload: object, method: 'POST' | 'PATCH' = 'POST') => call(token, method, `/worksite-tasks/${taskId}/measure`, payload);
  /** Sessions of this database waiting on a row lock right now. */
  async function lockWaits(): Promise<number> {
    const [row] = await h.base.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`;
    return row?.n ?? 0;
  }
  const codes = (reply: { json: () => unknown }) => (reply.json() as Refusal).errors.map((error) => error.code);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
  const progressOf = async (taskId: string) => (await h.base.worksiteTask.findUniqueOrThrow({ where: { id: taskId } })).progress;

  it('gives a task its own quantity under the planning’s right, records on it as any share, and changes it', async () => {
    const c = await aCompany();
    const given = await measure(c.planner, c.tasks.plain.id, { unit: 'ml', plannedQuantity: 120 });
    expect(given.statusCode).toBe(201);
    const own = given.json() as ITaskContractItem;
    expect(own).toMatchObject({ taskId: c.tasks.plain.id, unit: 'ml', plannedQuantity: 120, done: 0, ownMeasure: true, section: null });
    // The planner does not read prices: none, not even its 0.
    expect(own).not.toHaveProperty('unitPrice');

    const recorded = await call(c.planner, 'POST', `/task-contract-items/${own.id}/quantities`, { doneOn: today, quantity: 30 });
    expect(recorded.statusCode).toBe(201);
    expect(await progressOf(c.tasks.plain.id)).toBe(25);

    const changed = await measure(c.planner, c.tasks.plain.id, { plannedQuantity: 150 }, 'PATCH');
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ id: own.id, plannedQuantity: 150, done: 30, ownMeasure: true });
    expect(await progressOf(c.tasks.plain.id)).toBe(20);

    // Measured: the unit stays; a second one is refused.
    const unit = await measure(c.planner, c.tasks.plain.id, { unit: 'm2' }, 'PATCH');
    expect(unit.statusCode).toBe(409);
    expect((unit.json() as Refusal).errors).toEqual([expect.objectContaining({ field: 'unit', code: 'form.errors.contractItemMeasured' })]);
    const again = await measure(c.planner, c.tasks.plain.id, { unit: 'ml', plannedQuantity: 10 });
    expect(again.statusCode).toBe(409);
    expect(codes(again)).toEqual([PLAN_EDIT_ERRORS.taskMeasureMixed]);
    expect(await h.base.contractItem.count({ where: { worksiteId: c.first.id, origin: 'task' } })).toBe(1);
  });

  it('takes a task’s own quantity away with the task, when nothing was recorded on it', async () => {
    const c = await aCompany();
    expect((await measure(c.planner, c.tasks.plain.id, { unit: 'u', plannedQuantity: 2 })).statusCode).toBe(201);
    await h.as(c.organizationId, () => new WorksitePlanRepository(h.prisma).deleteLine(c.tasks.plain.id));
    expect(await h.base.contractItem.count({ where: { worksiteId: c.first.id, origin: 'task', deletedAt: null } })).toBe(0);
    expect(await h.base.contractItem.count({ where: { worksiteId: c.first.id, origin: 'contract', deletedAt: null } })).toBe(1);
  });

  it('answers 404 to a quantity given while its line was being deleted, and writes nothing', async () => {
    const c = await aCompany();
    // The line deleted as `DELETE /worksite-tasks/:id` does: the worksite held, then the line gone.
    let release!: () => void;
    let holding = false;
    const deleting = h.base.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "public"."worksites" WHERE "id" = ${c.first.id}::uuid FOR NO KEY UPDATE`;
        await tx.worksiteTask.deleteMany({ where: { id: c.tasks.plain.id } });
        holding = true;
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 20_000 },
    );
    await vi.waitFor(() => expect(holding).toBe(true));
    const given = measure(c.planner, c.tasks.plain.id, { unit: 'u', plannedQuantity: 2 });
    await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
    release();
    await deleting;
    expect((await given).statusCode).toBe(404);
    expect(await h.base.contractItem.count({ where: { worksiteId: c.first.id, origin: 'task' } })).toBe(0);
  });

  it('names the share by its task as it is called now, and says it on the planning’s line', async () => {
    const c = await aCompany();
    const own = (await measure(c.planner, c.tasks.plain.id, { unit: 'ml', plannedQuantity: 120 })).json() as ITaskContractItem;
    await h.base.worksiteTask.update({ where: { id: c.tasks.plain.id }, data: { label: 'Clôture grillagée' } });
    const shares = (await call(c.scheduler, 'GET', `/worksite-tasks/${c.tasks.plain.id}/contract-items`)).json() as ITaskContractItem[];
    expect(shares.map((share) => [share.id, share.label])).toEqual([[own.id, 'Clôture grillagée']]);
    // Whoever plans without reading the schedule sees it on the line.
    const lines = (await h.as(c.organizationId, () => new WorksitePlanRepository(h.prisma).findTree(c.first.id))).flatMap((line) => [line, ...line.children]);
    const measures = Object.fromEntries(lines.map((line) => [line.id, line.measure]));
    expect(measures[c.tasks.plain.id]).toEqual({ planned: 120, done: 0, unit: 'ml', ownMeasure: true });
    expect(measures[c.tasks.linked.id]).toEqual({ planned: 1000, done: 0, unit: 'm3', ownMeasure: false });
    expect(measures[c.tasks.done.id]).toBeNull();
  });

  it('decides on the task as it stands under its lock: made a control while the quantity waited, refused', async () => {
    const c = await aCompany();
    let release!: () => void;
    let holding = false;
    const changing = h.base.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "public"."worksite_tasks" WHERE "id" = ${c.tasks.plain.id}::uuid FOR UPDATE`;
        await tx.worksiteTask.update({ where: { id: c.tasks.plain.id }, data: { isControl: true } });
        holding = true;
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 20_000 },
    );
    await vi.waitFor(() => expect(holding).toBe(true));
    const given = measure(c.planner, c.tasks.plain.id, { unit: 'u', plannedQuantity: 2 });
    await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
    release();
    await changing;
    const reply = await given;
    expect(reply.statusCode).toBe(409);
    expect(codes(reply)).toEqual([PLAN_EDIT_ERRORS.taskIsControl]);
    expect(await h.base.contractItem.count({ where: { worksiteId: c.first.id, origin: 'task' } })).toBe(0);
  });

  it('answers 404 to items given while their line was being deleted, and writes nothing', async () => {
    const c = await aCompany();
    let release!: () => void;
    let holding = false;
    const deleting = h.base.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "public"."worksites" WHERE "id" = ${c.first.id}::uuid FOR NO KEY UPDATE`;
        await tx.worksiteTask.deleteMany({ where: { id: c.tasks.plain.id } });
        holding = true;
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 20_000 },
    );
    await vi.waitFor(() => expect(holding).toBe(true));
    const linking = call(c.scheduler, 'PUT', `/worksite-tasks/${c.tasks.plain.id}/contract-items`, { items: [{ contractItemId: c.item.id, plannedQuantity: 1 }] });
    await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
    release();
    await deleting;
    expect((await linking).statusCode).toBe(404);
    expect(await h.base.taskContractItem.count({ where: { taskId: c.tasks.plain.id } })).toBe(0);
  });

  it('links no item to a task marked done, as it gives it no quantity of its own: reopened first', async () => {
    const c = await aCompany();
    const linking = await call(c.scheduler, 'PUT', `/worksite-tasks/${c.tasks.done.id}/contract-items`, { items: [{ contractItemId: c.item.id, plannedQuantity: 1 }] });
    expect(linking.statusCode).toBe(409);
    expect((linking.json() as Refusal).errors).toEqual([expect.objectContaining({ field: 'items', code: PLAN_EDIT_ERRORS.taskDone })]);
    expect(await h.base.taskContractItem.count({ where: { taskId: c.tasks.done.id } })).toBe(0);
  });

  it('answers 400 to null in a change, never as if it were left out', async () => {
    const c = await aCompany();
    expect((await measure(c.planner, c.tasks.plain.id, { unit: 'u', plannedQuantity: 2 })).statusCode).toBe(201);
    for (const sent of [{ plannedQuantity: null }, { unit: null }, { unit: '' }]) {
      expect((await measure(c.planner, c.tasks.plain.id, sent, 'PATCH')).statusCode).toBe(400);
    }
  });

  it('refuses it on a task measured otherwise — each cause its own code — and writes nothing', async () => {
    const c = await aCompany();
    const sent = { unit: 'u', plannedQuantity: 4 };
    const refusals = [
      [c.tasks.linked.id, PLAN_EDIT_ERRORS.taskMeasureMixed],
      [c.tasks.control.id, PLAN_EDIT_ERRORS.taskIsControl],
      [c.tasks.parent.id, PLAN_EDIT_ERRORS.taskHasChildren],
      [c.tasks.done.id, PLAN_EDIT_ERRORS.taskDone],
    ] as const;
    for (const [taskId, code] of refusals) {
      const reply = await measure(c.planner, taskId, sent);
      expect(reply.statusCode).toBe(409);
      expect(codes(reply)).toEqual([code]);
    }
    expect((await measure(c.planner, c.tasks.plain.id, { plannedQuantity: 3 }, 'PATCH')).statusCode).toBe(404);

    // The other way: a task with its own quantity takes no item, whoever asks.
    expect((await measure(c.planner, c.tasks.plain.id, sent)).statusCode).toBe(201);
    const linking = await call(c.scheduler, 'PUT', `/worksite-tasks/${c.tasks.plain.id}/contract-items`, { items: [{ contractItemId: c.item.id, plannedQuantity: 1 }] });
    expect(linking.statusCode).toBe(409);
    expect(codes(linking)).toEqual([PLAN_EDIT_ERRORS.taskMeasureMixed]);
    expect((await call(c.scheduler, 'PUT', `/worksite-tasks/${c.tasks.plain.id}/contract-items`, { items: [] })).statusCode).toBe(409);
    expect(await h.base.taskContractItem.count({ where: { taskId: c.tasks.plain.id } })).toBe(1);

    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const closed = await measure(c.planner, c.tasks.plain.id, { plannedQuantity: 8 }, 'PATCH');
    expect(closed.statusCode).toBe(409);
    expect(codes(closed)).toEqual([PLAN_EDIT_ERRORS.worksiteCompleted]);
    expect(await h.base.contractItem.count({ where: { worksiteId: c.first.id, origin: 'task' } })).toBe(1);
  });

  it('asks for the planning’s right on the task’s own worksite, never the schedule’s, and never reaches another company', async () => {
    const c = await aCompany();
    const sent = { unit: 'u', plannedQuantity: 4 };
    // The schedule's holder does not plan.
    expect((await measure(c.scheduler, c.tasks.plain.id, sent)).statusCode).toBe(403);
    // The planner's right is on the first worksite only.
    expect([403, 404]).toContain((await measure(c.planner, c.tasks.elsewhere.id, sent)).statusCode);
    const other = await aCompany();
    expect((await measure(other.planner, c.tasks.plain.id, sent)).statusCode).toBe(404);
    expect(await h.base.contractItem.count({ where: { organizationId: c.organizationId, origin: 'task' } })).toBe(0);
  });

  it('is never seen by the schedule, a statement, the cost, the linear view, an import or a proposed planning', async () => {
    const c = await aCompany();
    const own = (await measure(c.planner, c.tasks.plain.id, { unit: 'ml', plannedQuantity: 120 })).json() as ITaskContractItem;
    expect((await call(c.planner, 'POST', `/task-contract-items/${own.id}/quantities`, { doneOn: '2026-11-05', quantity: 30 })).statusCode).toBe(201);
    const itemShare = await h.base.taskContractItem.findFirstOrThrow({ where: { contractItemId: c.item.id } });
    await h.as(c.organizationId, () => contract.recordQuantity(c.organizationId, { id: itemShare.id, taskId: c.tasks.linked.id, contractItemId: c.item.id, worksiteId: c.first.id, worksiteCompleted: false, worksiteStartsOn: '2026-11-01' }, { doneOn: '2026-11-05', quantity: 200, pkStartM: 0, pkEndM: 200, note: null }, c.admin));

    // The schedule, the item's own routes, and a list of a task.
    const items = (await call(c.scheduler, 'GET', `/worksites/${c.first.id}/contract-items`)).json() as IContractItem[];
    expect(items.map((item) => item.number)).toEqual(['A-1']);
    expect((await call(c.scheduler, 'PATCH', `/contract-items/${own.contractItemId}`, { label: 'Autre' })).statusCode).toBe(404);
    const linked = await call(c.scheduler, 'PUT', `/worksite-tasks/${c.tasks.linked.id}/contract-items`, { items: [{ contractItemId: own.contractItemId, plannedQuantity: 1 }] });
    expect(linked.statusCode).toBe(400);
    expect(codes(linked)).toEqual(['form.errors.unknownContractItem']);
    // The linear view.
    const view = (await call(c.scheduler, 'GET', `/worksites/${c.first.id}/linear-view`)).json() as ILinearView;
    expect(view.layers.map((layer) => layer.number)).toEqual(['A-1']);
    expect(view.total).toBe(1);
    // An import's numbers taken.
    expect([...(await h.as(c.organizationId, () => contract.itemNumbers(c.first.id)))]).toEqual(['A-1']);
    // A statement: the schedule's quantities only.
    const statement = await h.as(c.organizationId, () => new MeasurementRepository(h.prisma).create(c.organizationId, c.first.id, '2026-11-30', { id: c.admin, label: 'Amel B.' }));
    expect(statement.lines?.map((line) => [line.number, line.quantity])).toEqual([['A-1', 200]]);
    // The cost: earned from the schedule's items only.
    const finances = await h.as(c.organizationId, () => new CostFinancesRepository(h.prisma).inputs(c.first.id));
    expect(finances.contractItems).toEqual([{ contractQuantity: 1000, done: 200, unitPrice: 42_000 }]);
    // A proposed planning.
    const proposed = await h.as(c.organizationId, () => new PlanProposalRepository(h.prisma).findItems(c.first.id));
    expect(proposed?.map((item) => item.number)).toEqual(['A-1']);
    // While the task still reads its own.
    const shares = (await call(c.scheduler, 'GET', `/worksite-tasks/${c.tasks.plain.id}/contract-items`)).json() as ITaskContractItem[];
    expect(shares.map((share) => [share.id, share.ownMeasure, share.done])).toEqual([[own.id, true, 30]]);
  });
});
