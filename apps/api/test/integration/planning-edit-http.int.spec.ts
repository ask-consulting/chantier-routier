import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ControlResult, ExternalRole, Permission, PLAN_EDIT_ERRORS, siteToday, UserRole, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ControlCheckRepository } from '../../src/app/control-checks/infrastructure/control-check.repository';
import { AddWorksiteTaskHandler, DeleteWorksitePlanHandler, DeleteWorksiteTaskHandler, GetWorksitePlanHandler, InitializeWorksitePlanHandler, UpdateWorksiteTaskHandler } from '../../src/app/planning/application/worksite-plan.handlers';
import { PLAN_SOURCE_PORT } from '../../src/app/planning/domain/ports/plan-source.port';
import { WORKSITE_PLAN_REPOSITORY_PORT } from '../../src/app/planning/domain/ports/worksite-plan-repository.port';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { WorksitePlanController, WorksiteTaskController } from '../../src/app/planning/presentation/controllers/worksite-plan.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness } from './harness';

const SECRET = 'test-only-secret-for-the-planning-edit-spec-9a1f';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };
const codes = (body: unknown) => (body as Refusal).errors.map((error) => error.code);

/**
 * Editing a worksite's planning by hand (docs/22), through HTTP with the real
 * guards and Postgres: where a line lands, what keeps a line from getting
 * lines under it, and what another worksite's ids come to.
 */
describe('editing a planning by hand, through HTTP', () => {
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
      controllers: [WorksitePlanController, WorksiteTaskController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: WORKSITE_PLAN_REPOSITORY_PORT, useValue: new WorksitePlanRepository(h.prisma) },
        // One phase to start from: what a template gives, without its tables.
        { provide: PLAN_SOURCE_PORT, useValue: { findTemplate: async () => ({ nodes: [{ label: 'Terrassement', isControl: false, code: null, startPercent: null, durationPercent: null, children: [] }] }) } },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetWorksitePlanHandler,
        AddWorksiteTaskHandler,
        UpdateWorksiteTaskHandler,
        DeleteWorksiteTaskHandler,
        InitializeWorksitePlanHandler,
        DeleteWorksitePlanHandler,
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

  /** A company with two worksites; a manager of the first only, and a reader of it. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) => h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress' } });
    const [first, second] = [await site('RN7'), await site('RN8')];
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
    const manager = await holding(1, [Permission.WORKSITE_MANAGE]);
    const reader = await holding(2, []);
    const worker = await h.base.worker.create({ data: { organizationId, name: 'Zied' } });
    return { organizationId, first, second, manager, reader, worker };
  }

  const add = (token: string, worksiteId: string, payload: object) =>
    app.inject({ method: 'POST', url: `/worksites/${worksiteId}/plan/tasks`, headers: { authorization: `Bearer ${token}` }, payload });
  const patch = (token: string, id: string, payload: object) =>
    app.inject({ method: 'PATCH', url: `/worksite-tasks/${id}`, headers: { authorization: `Bearer ${token}` }, payload });
  const remove = (token: string, id: string) => app.inject({ method: 'DELETE', url: `/worksite-tasks/${id}`, headers: { authorization: `Bearer ${token}` } });
  const plan = async (token: string, worksiteId: string) =>
    ((await app.inject({ method: 'GET', url: `/worksites/${worksiteId}/plan`, headers: { authorization: `Bearer ${token}` } })).json() as IWorksitePlan).tasks;
  const added = async (token: string, worksiteId: string, payload: object) => {
    const reply = await add(token, worksiteId, payload);
    expect(reply.statusCode).toBe(201);
    return reply.json() as IWorksiteTask;
  };
  const labels = (tasks: IWorksiteTask[]): unknown[] => tasks.map((task) => (task.children.length ? [task.label, labels(task.children)] : task.label));

  it('starts a planning from nothing — phase, task, subtask, each where it is put — and refuses a level more', async () => {
    const c = await aCompany();
    const earthworks = await added(c.manager, c.first.id, { label: '  Terrassement  ' });
    expect(earthworks).toMatchObject({ level: 'phase', label: 'Terrassement', plannedStart: null, children: [] });
    const road = await added(c.manager, c.first.id, { label: 'Chaussée' });
    // Between the two, right after the first.
    await added(c.manager, c.first.id, { label: 'Assainissement', afterId: earthworks.id });
    const cut = await added(c.manager, c.first.id, { parentId: earthworks.id, label: 'Déblai' });
    expect(cut.level).toBe('task');
    const strip = await added(c.manager, c.first.id, { parentId: cut.id, label: 'Décapage', plannedStart: '2026-03-02', plannedEnd: '2026-03-06' });
    expect(strip).toMatchObject({ level: 'subtask', plannedStart: '2026-03-02', plannedEnd: '2026-03-06' });
    await added(c.manager, c.first.id, { parentId: road.id, label: 'Couche de base' });

    expect(labels(await plan(c.reader, c.first.id))).toEqual([['Terrassement', [['Déblai', ['Décapage']]]], 'Assainissement', ['Chaussée', ['Couche de base']]]);

    const deeper = await add(c.manager, c.first.id, { parentId: strip.id, label: 'Trop bas' });
    expect(deeper.statusCode).toBe(400);
    expect(codes(deeper.json())).toEqual([PLAN_EDIT_ERRORS.taskTooDeep]);
    const notBeside = await add(c.manager, c.first.id, { parentId: earthworks.id, label: 'x', afterId: road.id });
    expect(notBeside.statusCode).toBe(400);
    expect(codes(notBeside.json())).toEqual([PLAN_EDIT_ERRORS.afterNotSibling]);
  });

  it('moves a lowest line’s dates to its first line added without its own; the parent keeps none', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Terrassement' });
    const task = await added(c.manager, c.first.id, { parentId: phase.id, label: 'Déblai', plannedStart: '2026-03-02', plannedEnd: '2026-03-20' });
    const first = await added(c.manager, c.first.id, { parentId: task.id, label: 'Décapage' });
    expect(first).toMatchObject({ plannedStart: '2026-03-02', plannedEnd: '2026-03-20' });
    const second = await added(c.manager, c.first.id, { parentId: task.id, label: 'Purge' });
    expect(second).toMatchObject({ plannedStart: null, plannedEnd: null });
    const stored = await h.base.worksiteTask.findUniqueOrThrow({ where: { id: task.id } });
    expect([stored.plannedStart, stored.plannedEnd]).toEqual([null, null]);
  });

  it('adds nothing under a lowest line that holds something — its records stay where they are — nor under a control', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Terrassement' });
    const leaf = () => added(c.manager, c.first.id, { parentId: phase.id, label: `L ${randomUUID().slice(0, 4)}` });
    const uses: [string, (taskId: string) => Promise<unknown>][] = [
      ['progress', (id) => h.base.worksiteTask.update({ where: { id }, data: { progress: 10 } })],
      ['a worker', (id) => h.base.taskWorker.create({ data: { organizationId: c.organizationId, worksiteTaskId: id, workerId: c.worker.id, payMode: 'day', rate: 1n } })],
      ['an expense', (id) => h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, taskId: id, type: 'other', amount: 1n, date: new Date(), paidFrom: 'worksite_cash' } })],
      ['a day', (id) => h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: id, date: new Date('2026-11-02T00:00:00Z'), hoursWorked: 8, present: true } })],
      ['a budget', (id) => h.base.taskBudget.create({ data: { organizationId: c.organizationId, taskId: id, labor: 1n, version: 1, updatedById: randomUUID() } })],
      ['a control', (id) => h.base.worksiteTask.update({ where: { id }, data: { isControl: true } })],
    ];
    for (const [what, use] of uses) {
      const line = await leaf();
      await use(line.id);
      const refused = await add(c.manager, c.first.id, { parentId: line.id, label: 'Dessous' });
      expect([what, refused.statusCode, codes(refused.json())]).toEqual([what, 409, [PLAN_EDIT_ERRORS.taskInUse]]);
    }
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id, level: 'subtask' } })).toBe(0);
  });

  it('renames a line at any level, dates only on a lowest one; a completed worksite changes no more', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Terrassement' });
    await added(c.manager, c.first.id, { parentId: phase.id, label: 'Déblai' });
    expect((await patch(c.manager, phase.id, { label: '  Terrassements généraux ' })).statusCode).toBe(204);
    expect((await plan(c.reader, c.first.id))[0]!.label).toBe('Terrassements généraux');
    expect(codes((await patch(c.manager, phase.id, { plannedStart: '2026-03-02', plannedEnd: '2026-03-03' })).json())).toEqual(['form.errors.taskDatesFromChildren']);
    // A change never clears: `null` is not « left out ».
    const leaf = (await plan(c.reader, c.first.id))[0]!.children[0]!;
    for (const payload of [{ label: null }, { plannedStart: null, plannedEnd: null }, { plannedStart: '2026-03-02', plannedEnd: null }]) {
      const refused = await patch(c.manager, leaf.id, payload);
      expect([payload, refused.statusCode]).toEqual([payload, 400]);
    }
    const nullOnAdd = await add(c.manager, c.first.id, { label: 'x', plannedStart: null, plannedEnd: null });
    expect(nullOnAdd.statusCode).toBe(400);
    expect((await h.base.worksiteTask.findUniqueOrThrow({ where: { id: leaf.id } })).label).toBe('Déblai');
    for (const payload of [{}, { label: '   ' }, { label: 'x'.repeat(201) }, { plannedStart: '2026-03-02' }]) {
      expect((await patch(c.manager, phase.id, payload)).statusCode).toBe(400);
    }

    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const renamed = await patch(c.manager, phase.id, { label: 'Encore' });
    const more = await add(c.manager, c.first.id, { label: 'Encore' });
    for (const reply of [renamed, more]) {
      expect(reply.statusCode).toBe(409);
      expect(codes(reply.json())).toEqual([PLAN_EDIT_ERRORS.worksiteCompleted]);
    }
  });

  it('knows no line of another worksite, nor one it cannot manage: 404 as unknown, 403 without the right', async () => {
    const c = await aCompany();
    const theirs = await aCompany();
    const elsewhere = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, level: 'phase', label: 'RN8', sortOrder: 1 } });
    const foreign = await h.base.worksiteTask.create({ data: { organizationId: theirs.organizationId, worksiteId: theirs.first.id, level: 'phase', label: 'Leur', sortOrder: 1 } });
    const mine = await added(c.manager, c.first.id, { label: 'Terrassement' });
    for (const payload of [{ parentId: elsewhere.id, label: 'x' }, { parentId: foreign.id, label: 'x' }, { afterId: elsewhere.id, label: 'x' }, { afterId: foreign.id, label: 'x' }]) {
      expect((await add(c.manager, c.first.id, payload)).statusCode).toBe(404);
    }
    // The other worksite's planning, or another company's: outside this manager's access, as unknown.
    expect((await add(c.manager, c.second.id, { label: 'x' })).statusCode).toBe(404);
    expect((await add(c.manager, theirs.first.id, { label: 'x' })).statusCode).toBe(404);
    expect((await patch(c.manager, foreign.id, { label: 'x' })).statusCode).toBe(404);
    expect((await patch(c.manager, elsewhere.id, { label: 'x' })).statusCode).toBe(404);
    expect((await h.base.worksiteTask.findUniqueOrThrow({ where: { id: elsewhere.id } })).label).toBe('RN8');
    expect((await add(c.reader, c.first.id, { label: 'x' })).statusCode).toBe(403);
    expect((await patch(c.reader, mine.id, { label: 'x' })).statusCode).toBe(403);
    expect(await h.base.worksiteTask.count({ where: { OR: [{ parentId: elsewhere.id }, { parentId: foreign.id }] } })).toBe(0);
  });

  it('takes a control, or a line under it, one after the other: never a check on a line that has lines under it', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Essais' });
    // A control line from a plan, with lines under it: a check sent before they came is refused.
    const control = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, parentId: phase.id, level: 'task', label: 'Essai de plaque', sortOrder: 9, isControl: true } });
    await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, parentId: control.id, level: 'subtask', label: 'Point 1', sortOrder: 1 } });
    const checks = new ControlCheckRepository(h.prisma);
    await expect(
      h.as(c.organizationId, () =>
        checks.create({ organizationId: c.organizationId, worksiteId: c.first.id, taskId: control.id, result: ControlResult.ACCEPTED, comment: null, photoFileIds: [], author: { id: randomUUID(), label: 'Chef' }, sentAt: new Date(), clientId: randomUUID(), requestDigest: randomUUID() }),
      ),
    ).rejects.toMatchObject({ kind: 'conflict', fieldErrors: [expect.objectContaining({ field: 'taskId', code: PLAN_EDIT_ERRORS.taskHasChildren })] });
    expect(await h.base.controlCheck.count({ where: { taskId: control.id } })).toBe(0);
  });

  it('adds two lines at once in their order, each its own place', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Terrassement' });
    const results = await atOnce([1, 2, 3, 4].map((n) => () => add(c.manager, c.first.id, { parentId: phase.id, label: `T${n}` })));
    expect(results.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0))).toEqual([201, 201, 201, 201]);
    const orders = (await h.base.worksiteTask.findMany({ where: { parentId: phase.id }, select: { sortOrder: true } })).map((row) => row.sortOrder);
    expect(new Set(orders).size).toBe(4);
  });

  it('deletes a line and all under it, with what only describes them — people, budget, contract items with no quantity', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Terrassement' });
    const task = await added(c.manager, c.first.id, { parentId: phase.id, label: 'Déblai' });
    const sub = await added(c.manager, c.first.id, { parentId: task.id, label: 'Décapage' });
    const kept = await added(c.manager, c.first.id, { label: 'Chaussée' });
    await h.base.taskWorker.create({ data: { organizationId: c.organizationId, worksiteTaskId: sub.id, workerId: c.worker.id, payMode: 'day', rate: 1n } });
    await h.base.taskBudget.create({ data: { organizationId: c.organizationId, taskId: sub.id, labor: 1n, version: 1, updatedById: randomUUID() } });
    const item = await h.base.contractItem.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, number: '1.1', label: 'Déblai', unit: 'm3', unitPrice: 1n, contractQuantity: 10, position: 1 } });
    await h.base.taskContractItem.create({ data: { organizationId: c.organizationId, taskId: sub.id, contractItemId: item.id, plannedQuantity: 10 } });

    expect((await remove(c.manager, phase.id)).statusCode).toBe(204);
    expect(labels(await plan(c.reader, c.first.id))).toEqual(['Chaussée']);
    expect(await h.base.taskWorker.count({ where: { worksiteTaskId: sub.id } })).toBe(0);
    // The item stays the schedule's: only its link to the line went.
    expect(await h.base.contractItem.count({ where: { id: item.id } })).toBe(1);
    // Gone: the same 404 as a line never known.
    expect((await remove(c.manager, phase.id)).statusCode).toBe(404);
    expect((await patch(c.manager, task.id, { label: 'x' })).statusCode).toBe(404);
    expect(kept.id).toBeDefined();
  });

  it('keeps a line a fact is recorded on — itself or a line under it — whatever the database would clear', async () => {
    const c = await aCompany();
    const facts: [string, (taskId: string) => Promise<unknown>][] = [
      ['a day', (id) => h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: id, date: new Date('2026-11-02T00:00:00Z'), hoursWorked: 8, present: true } })],
      ['an expense cancelled', (id) => h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, taskId: id, type: 'other', amount: 1n, date: new Date(), paidFrom: 'worksite_cash', cancelledAt: new Date(), cancelReason: 'doublon' } })],
      ['a rate', (id) => h.base.workerRateChange.create({ data: { organizationId: c.organizationId, workerId: c.worker.id, taskId: id, scope: 'task', payMode: 'day', rate: 1n, effectiveFrom: new Date('2026-11-01T00:00:00Z') } })],
      ['a check', (id) => h.base.controlCheck.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, taskId: id, result: 'accepted', checkedAt: new Date(), checkedById: randomUUID(), checkedByLabel: 'x', clientId: randomUUID(), requestDigest: 'x' } })],
      ['a quantity', async (id) => {
        const item = await h.base.contractItem.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, number: `${randomUUID().slice(0, 4)}`, label: 'x', unit: 'm3', unitPrice: 1n, contractQuantity: 10, position: 1 } });
        const share = await h.base.taskContractItem.create({ data: { organizationId: c.organizationId, taskId: id, contractItemId: item.id, plannedQuantity: 10 } });
        return h.base.quantityEntry.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, taskContractItemId: share.id, doneOn: new Date('2026-11-02T00:00:00Z'), quantity: 1, enteredById: randomUUID() } });
      }],
      // A day moved off the line since: only its history still names it, with no key to keep it.
      ['a day moved away', async (id) => {
        const moved = await h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: null, date: new Date('2026-11-03T00:00:00Z'), hoursWorked: 8, present: true } });
        return h.base.timesheetCorrection.create({
          data: { organizationId: c.organizationId, timesheetId: moved.id, correctedById: randomUUID(), correctedByLabel: 'x', previousPresent: true, previousHours: 8, previousTaskId: id, present: true, hours: 8, taskId: null, reason: 'mauvaise ligne' },
        });
      }],
    ];
    for (const [what, fact] of facts) {
      const phase = await added(c.manager, c.first.id, { label: `P ${what}` });
      const leaf = await added(c.manager, c.first.id, { parentId: phase.id, label: 'Dessous' });
      await fact(leaf.id);
      for (const line of [phase, leaf]) {
        const refused = await remove(c.manager, line.id);
        expect([what, refused.statusCode, codes(refused.json())]).toEqual([what, 409, [PLAN_EDIT_ERRORS.taskHasRecords]]);
      }
      expect(await h.base.worksiteTask.count({ where: { id: { in: [phase.id, leaf.id] } } })).toBe(2);
    }
  });

  it('deletes nothing of another worksite or company, nor on a completed worksite, nor without the right', async () => {
    const c = await aCompany();
    const theirs = await aCompany();
    const elsewhere = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, level: 'phase', label: 'RN8', sortOrder: 1 } });
    const foreign = await h.base.worksiteTask.create({ data: { organizationId: theirs.organizationId, worksiteId: theirs.first.id, level: 'phase', label: 'Leur', sortOrder: 1 } });
    const mine = await added(c.manager, c.first.id, { label: 'Terrassement' });
    expect((await remove(c.manager, elsewhere.id)).statusCode).toBe(404);
    expect((await remove(c.manager, foreign.id)).statusCode).toBe(404);
    expect((await remove(c.reader, mine.id)).statusCode).toBe(403);
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const completed = await remove(c.manager, mine.id);
    expect(completed.statusCode).toBe(409);
    expect(codes(completed.json())).toEqual([PLAN_EDIT_ERRORS.worksiteCompleted]);
    expect(await h.base.worksiteTask.count({ where: { id: { in: [elsewhere.id, foreign.id, mine.id] } } })).toBe(3);
  });

  it('waits for a day being written on the line, and then keeps the line — never deletes it from under the day', async () => {
    const c = await aCompany();
    const line = await added(c.manager, c.first.id, { label: 'Déblai' });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let written!: () => void;
    const inserted = new Promise<void>((resolve) => (written = resolve));
    // A day written, its transaction still open when the delete starts.
    const day = h.base.$transaction(async (tx) => {
      await tx.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: line.id, date: new Date('2026-11-02T00:00:00Z'), hoursWorked: 8, present: true } });
      written();
      await held;
    });
    await inserted;
    const deleting = remove(c.manager, line.id);
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await day;
    const reply = await deleting;
    expect(reply.statusCode).toBe(409);
    expect(codes(reply.json())).toEqual([PLAN_EDIT_ERRORS.taskHasRecords]);
    expect(await h.base.timesheet.count({ where: { taskId: line.id } })).toBe(1);
  });

  it('deletes or records, never both: a day written on a line as it is deleted is kept with its line', async () => {
    const c = await aCompany();
    for (let round = 0; round < 5; round += 1) {
      const line = await added(c.manager, c.first.id, { label: `R${round}` });
      const [deleted, day] = await atOnce<unknown>([
        () => remove(c.manager, line.id),
        () => h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: line.id, date: new Date(`2026-11-0${round + 1}T00:00:00Z`), hoursWorked: 8, present: true } }),
      ]);
      const status = deleted.status === 'fulfilled' ? (deleted.value as { statusCode: number }).statusCode : 0;
      if (day.status === 'fulfilled') {
        // The day made it: the line is kept, never deleted from under it.
        expect([round, status]).toEqual([round, 409]);
        expect(await h.base.timesheet.count({ where: { taskId: line.id } })).toBe(1);
      } else {
        expect([round, status]).toEqual([round, 204]);
      }
    }
  });

  it('keeps the whole planning while a day’s history names one of its lines — 409, never a 500', async () => {
    const c = await aCompany();
    const left = await added(c.manager, c.first.id, { label: 'Déblai' });
    // A day moved off it: only its history names it now.
    const moved = await h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: null, date: new Date('2026-11-03T00:00:00Z'), hoursWorked: 8, present: true } });
    await h.base.timesheetCorrection.create({
      data: { organizationId: c.organizationId, timesheetId: moved.id, correctedById: randomUUID(), correctedByLabel: 'x', previousPresent: true, previousHours: 8, previousTaskId: left.id, present: true, hours: 8, taskId: null, reason: 'mauvaise ligne' },
    });
    const refused = await app.inject({ method: 'DELETE', url: `/worksites/${c.first.id}/plan`, headers: { authorization: `Bearer ${c.manager}` } });
    expect([refused.statusCode, codes(refused.json())]).toEqual([409, [PLAN_EDIT_ERRORS.planHasRecords]]);
    expect(await h.base.worksiteTask.count({ where: { id: left.id } })).toBe(1);
  });

  it('keeps a line under a parent of its own worksite, in the database itself', async () => {
    const c = await aCompany();
    const phase = await added(c.manager, c.first.id, { label: 'Terrassement' });
    await expect(
      h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, parentId: phase.id, level: 'task', label: 'Ailleurs', sortOrder: 1 } }),
    ).rejects.toThrow(/fk_worksite_tasks_parent|Foreign key/);
  });

  it('lets a worksite go with the history of its days — the keys judged once the cascade is done — and keeps a line of its own company only', async () => {
    const c = await aCompany();
    const theirs = await aCompany();
    const line = await added(c.manager, c.first.id, { label: 'Déblai' });
    const other = await added(c.manager, c.first.id, { label: 'Remblai' });
    const day = await h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: c.worker.id, taskId: other.id, date: new Date('2026-11-03T00:00:00Z'), hoursWorked: 8, present: true } });
    const correction = (organizationId: string, previousTaskId: string, taskId: string) =>
      h.base.timesheetCorrection.create({
        data: { organizationId, timesheetId: day.id, correctedById: randomUUID(), correctedByLabel: 'x', previousPresent: true, previousHours: 8, previousTaskId, present: true, hours: 8, taskId, reason: 'mauvaise ligne' },
      });
    await correction(c.organizationId, line.id, other.id);
    // Another company's correction naming this line: refused by the key, its company in it.
    await expect(correction(theirs.organizationId, line.id, other.id)).rejects.toThrow(/fk_timesheet_corrections|Foreign key/);

    // The worksite deleted for good: its lines, its days and their history go together.
    await h.base.worksite.delete({ where: { id: c.first.id } });
    expect(await h.base.timesheetCorrection.count({ where: { timesheetId: day.id } })).toBe(0);
    expect(await h.base.worksiteTask.count({ where: { id: { in: [line.id, other.id] } } })).toBe(0);
  });

  it('judges the keys of a day’s history at the end of the statement (NO ACTION), never at once', async () => {
    // The cascade above passes with RESTRICT too, on today's order of the cascades: the catalog says which it is.
    const keys = await h.base.$queryRaw<{ conname: string; confdeltype: string }[]>`
      SELECT conname, confdeltype FROM pg_constraint WHERE conname IN ('fk_timesheet_corrections_task', 'fk_timesheet_corrections_previous_task') ORDER BY conname`;
    expect(keys).toEqual([
      { conname: 'fk_timesheet_corrections_previous_task', confdeltype: 'a' },
      { conname: 'fk_timesheet_corrections_task', confdeltype: 'a' },
    ]);
  });

  it('starts no planning, nor deletes one, on a completed worksite — as every edit of it', async () => {
    const c = await aCompany();
    await h.base.worksite.update({ where: { id: c.first.id }, data: { plannedStartDate: new Date('2026-01-05T00:00:00Z'), plannedEndDate: new Date('2026-06-30T00:00:00Z') } });
    const start = (worksiteId: string) =>
      app.inject({ method: 'POST', url: `/worksites/${worksiteId}/plan`, headers: { authorization: `Bearer ${c.manager}` }, payload: { templateId: randomUUID() } });
    const drop = (worksiteId: string) => app.inject({ method: 'DELETE', url: `/worksites/${worksiteId}/plan`, headers: { authorization: `Bearer ${c.manager}` } });

    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const refused = await start(c.first.id);
    expect([refused.statusCode, codes(refused.json())]).toEqual([409, [PLAN_EDIT_ERRORS.worksiteCompleted]]);
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(0);

    // Started while it was in progress, then completed: kept.
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'in_progress' } });
    expect((await start(c.first.id)).statusCode).toBe(201);
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const kept = await drop(c.first.id);
    expect([kept.statusCode, codes(kept.json())]).toEqual([409, [PLAN_EDIT_ERRORS.worksiteCompleted]]);
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(1);

    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'in_progress' } });
    expect((await drop(c.first.id)).statusCode).toBe(204);
  });

  describe('the actual dates (docs/33 §3.3)', () => {
    const at = (day: string) => new Date(`${day}T00:00:00Z`);

    /** The facts of a line, written as each module keeps them — in the company and the worksite named, which are not always the line's. */
    function factsOf(c: Awaited<ReturnType<typeof aCompany>>, worksiteId = c.first.id) {
      const on = { organizationId: c.organizationId, worksiteId };
      return {
        task: (label: string, over: { isControl?: boolean; progress?: number; parentId?: string; level?: string } = {}) =>
          h.base.worksiteTask.create({ data: { ...on, level: 'task', sortOrder: 1, label, ...over } as never }),
        worked: async (taskId: string, day: string, over: { present?: boolean } = {}) => {
          const worker = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Zied Trabelsi' } });
          await h.base.timesheet.create({ data: { ...on, workerId: worker.id, taskId, date: at(day), hoursWorked: 8, present: true, payMode: 'day', rate: 47_000n, ...over } });
        },
        measured: async (taskId: string, entries: [string, number][]) => {
          const item = await h.base.contractItem.create({ data: { ...on, number: randomUUID().slice(0, 6), label: 'BB', unit: 't', unitPrice: 0n, contractQuantity: 10, position: 1 } });
          const share = await h.base.taskContractItem.create({ data: { organizationId: c.organizationId, taskId, contractItemId: item.id, plannedQuantity: 10 } });
          for (const [day, quantity] of entries) {
            await h.base.quantityEntry.create({ data: { ...on, taskContractItemId: share.id, doneOn: at(day), quantity, enteredById: randomUUID() } });
          }
        },
        checked: (taskId: string, checkedAt: string) =>
          h.base.controlCheck.create({ data: { ...on, taskId, result: ControlResult.ACCEPTED, checkedById: randomUUID(), checkedByLabel: 'Sami Gharbi', checkedAt: new Date(checkedAt), clientId: randomUUID(), requestDigest: 'x' } }),
        marked: (taskId: string, when: string, by: { byId: string; byLabel: string } | null = { byId: randomUUID(), byLabel: 'Sami Gharbi' }) =>
          h.base.taskCompletion.create({ data: { id: randomUUID(), ...on, taskId, kind: 'done', at: new Date(when), ...by } }),
      };
    }
    const datesOf = async (token: string, worksiteId: string) =>
      Object.fromEntries((await plan(token, worksiteId)).map((line) => [line.label, [line.actualStart, line.actualEnd]]));

    it('starts a line on the first day of a fact, whichever the source, at the site’s hour', async () => {
      const c = await aCompany();
      const facts = factsOf(c);
      const worked = await facts.task('Pointée');
      await facts.worked(worked.id, '2026-11-04');
      await facts.worked(worked.id, '2026-11-03');
      const measured = await facts.task('Mesurée');
      await facts.measured(measured.id, [['2026-11-06', 4], ['2026-11-05', 2]]);
      const control = await facts.task('Contrôlée', { isControl: true });
      // 23:30 UTC on the 9th: the 10th in Tunis.
      await facts.checked(control.id, '2026-11-09T23:30:00Z');
      const marked = await facts.task('Cochée');
      await facts.marked(marked.id, '2026-11-11T23:30:00Z');
      const both = await facts.task('Pointée puis cochée');
      await facts.worked(both.id, '2026-11-07');
      await facts.marked(both.id, '2026-11-12T09:00:00Z');
      await facts.task('Jamais commencée');

      const dates = await datesOf(c.reader, c.first.id);
      expect(Object.fromEntries(Object.entries(dates).map(([label, [start]]) => [label, start]))).toEqual({
        Pointée: '2026-11-03',
        Mesurée: '2026-11-05',
        Contrôlée: '2026-11-10',
        Cochée: '2026-11-12',
        'Pointée puis cochée': '2026-11-07',
        'Jamais commencée': null,
      });
    });

    it('does not start a line on what is not a fact: an absence, a quantity corrected to nothing, a percentage taken over', async () => {
      const c = await aCompany();
      const facts = factsOf(c);
      const absent = await facts.task('Absence');
      await facts.worked(absent.id, '2026-11-03', { present: false });
      const emptied = await facts.task('Corrigée à 0');
      await facts.measured(emptied.id, [['2026-11-03', 0]]);
      const taken = await facts.task('Reprise');
      await facts.marked(taken.id, '2026-11-03T09:00:00Z', null);
      // Reopened by a person since: undone, not started.
      await h.base.taskCompletion.create({
        data: { id: randomUUID(), organizationId: c.organizationId, worksiteId: c.first.id, taskId: taken.id, kind: 'reopened', at: at('2026-11-04'), byId: randomUUID(), byLabel: 'Sami Gharbi', reason: 'Pas faite' },
      });

      expect(Object.values(await datesOf(c.reader, c.first.id)).map(([start]) => start)).toEqual([null, null, null]);
    });

    it('takes the day of what is left when the first fact is corrected away — a quantity to 0, a presence to an absence', async () => {
      const c = await aCompany();
      const facts = factsOf(c);
      const measured = await facts.task('Mesurée');
      await facts.measured(measured.id, [['2026-11-03', 5], ['2026-11-06', 2]]);
      const worked = await facts.task('Pointée');
      await facts.worked(worked.id, '2026-11-04');
      await facts.worked(worked.id, '2026-11-07');
      expect(await datesOf(c.reader, c.first.id)).toEqual({ Mesurée: ['2026-11-03', null], Pointée: ['2026-11-04', null] });

      await h.base.quantityEntry.updateMany({ where: { worksiteId: c.first.id, doneOn: at('2026-11-03') }, data: { quantity: 0 } });
      await h.base.timesheet.updateMany({ where: { taskId: worked.id, date: at('2026-11-04') }, data: { present: false } });
      expect(await datesOf(c.reader, c.first.id)).toEqual({ Mesurée: ['2026-11-06', null], Pointée: ['2026-11-07', null] });
    });

    it('ends a line the day it reached 100 %, at the site’s hour, never before it started — and not while it is under', async () => {
      const c = await aCompany();
      const facts = factsOf(c);
      const finished = async (label: string, completedAt: string) => {
        const task = await facts.task(label, { progress: 100 });
        // The trigger dates it now, and keeps that: set back past it, in this transaction only.
        await h.base.$transaction([
          h.base.$executeRaw`SET LOCAL session_replication_role = replica`,
          h.base.worksiteTask.update({ where: { id: task.id }, data: { completedAt: new Date(completedAt) } }),
        ]);
        return task;
      };
      await facts.worked((await finished('Finie', '2026-11-20T23:30:00Z')).id, '2026-11-03');
      // Taken over at 100 % on the 10th, then worked on again.
      await facts.worked((await finished('Reprise', '2026-11-10T09:00:00Z')).id, '2026-11-15');
      await facts.worked((await facts.task('En cours', { progress: 60 })).id, '2026-11-03');

      expect(await datesOf(c.reader, c.first.id)).toEqual({ Finie: ['2026-11-03', '2026-11-21'], Reprise: ['2026-11-10', '2026-11-10'], 'En cours': ['2026-11-03', null] });
    });

    it('gives no date from another company’s facts, nor another worksite’s, even written on this line’s id', async () => {
      const [mine, theirs] = [await aCompany(), await aCompany()];
      const line = await factsOf(mine).task('Couche de base');
      // The two sources whose key names the line alone: the others cannot even be written so.
      await factsOf(theirs).worked(line.id, '2026-11-01');
      await factsOf(mine, mine.second.id).worked(line.id, '2026-11-02');
      await factsOf(theirs).measured(line.id, [['2026-11-01', 5]]);
      expect(await h.base.timesheet.count({ where: { taskId: line.id } })).toBe(2);
      for (const elsewhere of [factsOf(theirs), factsOf(mine, mine.second.id)]) {
        await expect(elsewhere.checked(line.id, '2026-11-01T09:00:00Z')).rejects.toThrow(/fk_control_checks_worksite_tasks/);
        await expect(elsewhere.marked(line.id, '2026-11-01T09:00:00Z')).rejects.toThrow(/fk_task_completions_worksite_tasks/);
      }

      expect(await datesOf(mine.reader, mine.first.id)).toEqual({ 'Couche de base': [null, null] });
      await factsOf(mine).worked(line.id, '2026-11-08');
      expect(await datesOf(mine.reader, mine.first.id)).toEqual({ 'Couche de base': ['2026-11-08', null] });
    });

    it('says a day and nothing else to a reader of the worksite alone — and no actual date to an outside party, on a line or under a phase', async () => {
      const c = await aCompany();
      const facts = factsOf(c);
      const phase = await facts.task('Chaussée', { level: 'phase' });
      const under = await facts.task('Couche de base', { parentId: phase.id, progress: 100 });
      const line = await facts.task('Enrobé', { level: 'phase', progress: 100 });
      for (const worked of [under, line, line]) {
        await facts.worked(worked.id, '2026-11-03');
      }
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
      const profile = await h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ] } });
      await h.base.userAccess.create({
        data: { organizationId: c.organizationId, userId: outside.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } },
      });
      h.access.changed();
      const outsider = await jwt.signAsync({ sub: outside.id, org: c.organizationId, role: UserRole.WORKER, email: 'ext@int.test' }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });

      const today = siteToday(new Date());
      for (const [token, dates] of [[c.reader, ['2026-11-03', today]], [outsider, [null, null]]] as const) {
        const named = token === c.reader ? ['doneByLabel'] : [];
        const lines = await plan(token, c.first.id);
        const read = lines.find((one) => one.label === 'Enrobé');
        const child = lines.find((one) => one.label === 'Chaussée')!.children[0]!;
        expect([read!.actualStart, read!.actualEnd]).toEqual(dates);
        expect([child.actualStart, child.actualEnd]).toEqual(dates);
        // All the rest as everyone reads it.
        expect([read!.progress, child.progress]).toEqual([100, 100]);
        // Who marked a line, at any depth: named to the company only.
        expect('doneByLabel' in child).toBe(token === c.reader);
        expect(Object.keys(read!).sort()).toEqual(
          ['actualEnd', 'actualStart', 'children', 'completionId', 'doneAt', ...named, 'id', 'isControl', 'label', 'level', 'measure', 'plannedEnd', 'plannedStart', 'progress', 'progressBy', 'progressFromQuantities'],
        );
        expect(JSON.stringify(read)).not.toMatch(/Zied|Trabelsi|47000/);
      }
    });
  });
});
