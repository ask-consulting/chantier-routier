import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExternalRole, ICompletionEvent, Permission, PLAN_EDIT_ERRORS, PROGRESS_ERRORS, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { WorksiteTeamRepository } from '../../src/app/planning/infrastructure/repositories/worksite-team.repository';
import { UpdateTaskProgressHandler } from '../../src/app/planning/application/worksite-team.handlers';
import { WORKSITE_PLAN_REPOSITORY_PORT } from '../../src/app/planning/domain/ports/worksite-plan-repository.port';
import { WORKSITE_TEAM_PORT } from '../../src/app/planning/domain/ports/worksite-team.port';
import { WorksiteTaskController } from '../../src/app/planning/presentation/controllers/worksite-plan.controller';
import { COMPLETION_HANDLERS } from '../../src/app/progress/application/completion.handlers';
import { COMPLETION_PORT } from '../../src/app/progress/domain/completion.port';
import { CompletionRepository } from '../../src/app/progress/infrastructure/completion.repository';
import { CompletionController } from '../../src/app/progress/presentation/completion.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-completions-http-spec-41d9';
const ISSUER = 'chantia-identity';

/**
 * The box « done » through HTTP (docs/27): the real guards, the real
 * repository through the tenant filter, the real error filter. A key sent
 * again is the same mark; an event since the one read stops a write; a
 * reopening says why, and needs its own right.
 */
describe('the box « done », through HTTP', () => {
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
      controllers: [CompletionController, WorksiteTaskController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: COMPLETION_PORT, useValue: new CompletionRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        // The percentage still entered by PATCH …/progress (provisional, until step 4).
        { provide: WORKSITE_PLAN_REPOSITORY_PORT, useValue: new WorksitePlanRepository(h.prisma) },
        { provide: WORKSITE_TEAM_PORT, useValue: new WorksiteTeamRepository(h.prisma, new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant))) },
        UpdateTaskProgressHandler,
        ...COMPLETION_HANDLERS,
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

  /** A company: a worksite with a box, a measured task, a control and a parent; another worksite's box; accounts holding only what is named, on the first. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) => h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress' } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const task = (worksiteId: string, label: string, over: { parentId?: string; isControl?: boolean; progress?: number; requalify?: boolean } = {}) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId, level: over.parentId ? 'subtask' : 'task', label, sortOrder: 1, ...over } });
    const box = await task(first.id, 'Signalisation');
    const measured = await task(first.id, 'Enrobé');
    const item = await h.base.contractItem.create({ data: { organizationId, worksiteId: first.id, number: '1', label: 'BB', unit: 't', unitPrice: 0n, contractQuantity: 10, position: 1 } });
    await h.base.taskContractItem.create({ data: { organizationId, taskId: measured.id, contractItemId: item.id, plannedQuantity: 10 } });
    const control = await task(first.id, 'Contrôle', { isControl: true });
    const parent = await task(first.id, 'Bordures');
    await task(first.id, 'Bordures T2', { parentId: parent.id });
    const elsewhere = await task(second.id, 'Terrassement');
    const token = (id: string, role: UserRole) => jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (accountIndex: number, permissions: Permission[]) => {
      const account = accounts[accountIndex]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return { id: account.id, token: await token(account.id, UserRole.WORKER) };
    };
    const marker = await holding(1, [Permission.PROGRESS_RECORD]);
    const manager = await holding(2, [Permission.PROGRESS_RECORD, Permission.PROGRESS_REOPEN]);
    const reader = await holding(3, []);
    return { organizationId, first, second, box, measured, control, parent, elsewhere, marker, manager, reader, task };
  }

  const call = (token: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const codes = (response: { json: () => unknown }) => ((response.json() as { errors?: { field: string; code: string }[] }).errors ?? []).map((error) => `${error.field}:${error.code}`);
  const done = (token: string, taskId: string, basedOn: string | null, clientId: string = randomUUID()) =>
    call(token, 'POST', `/worksite-tasks/${taskId}/done`, { clientId, basedOn });
  const reopen = (token: string, taskId: string, basedOn: string | null, reason = 'Panneau tombé') =>
    call(token, 'POST', `/worksite-tasks/${taskId}/reopen`, { reason, basedOn });
  const percentage = (token: string, taskId: string, progress: number, previousProgress?: number) =>
    call(token, 'PATCH', `/worksite-tasks/${taskId}/progress`, { progress, ...(previousProgress === undefined ? {} : { previousProgress }) });
  const progressOf = async (taskId: string) => (await h.base.worksiteTask.findUniqueOrThrow({ where: { id: taskId } })).progress;

  it('marks a box once under its key: 201, then 200 with the same mark; another task, author or basedOn under it is refused', async () => {
    const c = await aCompany();
    const key = randomUUID();
    const first = await done(c.marker.token, c.box.id, null, key);
    expect(first.statusCode).toBe(201);
    const mark = first.json() as ICompletionEvent;
    expect(mark).toMatchObject({ kind: 'done', byLabel: 'Test 1', reason: null });
    expect(await progressOf(c.box.id)).toBe(100);
    expect((await h.base.worksiteTask.findUniqueOrThrow({ where: { id: c.box.id } })).completedAt).not.toBeNull();

    const again = await done(c.marker.token, c.box.id, null, key);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(mark);
    expect(await h.base.taskCompletion.count({ where: { taskId: c.box.id } })).toBe(1);

    const other = await c.task(c.first.id, 'Nettoyage');
    expect(codes(await done(c.marker.token, other.id, null, key))).toEqual([`clientId:${PROGRESS_ERRORS.clientIdTaken}`]);
    expect(codes(await done(c.manager.token, c.box.id, null, key))).toEqual([`clientId:${PROGRESS_ERRORS.clientIdTaken}`]);
    expect(codes(await done(c.marker.token, c.box.id, mark.id, key))).toEqual([`clientId:${PROGRESS_ERRORS.clientIdTaken}`]);
    expect(await h.base.taskCompletion.count({ where: { taskId: { in: [c.box.id, other.id] } } })).toBe(1);
  });

  it('answers a replay with its mark even after the task was reopened since', async () => {
    const c = await aCompany();
    const key = randomUUID();
    const mark = (await done(c.marker.token, c.box.id, null, key)).json() as ICompletionEvent;
    expect((await reopen(c.manager.token, c.box.id, mark.id)).statusCode).toBe(201);

    const again = await done(c.marker.token, c.box.id, null, key);
    expect(again.statusCode).toBe(200);
    expect((again.json() as ICompletionEvent).id).toBe(mark.id);
    expect(await progressOf(c.box.id)).toBe(0);
  });

  it('refuses a mark against an event no longer the latest — naming who made it — and takes one against the latest', async () => {
    const c = await aCompany();
    const mark = (await done(c.manager.token, c.box.id, null)).json() as ICompletionEvent;

    // Read before the mark: stale, someone marked it meanwhile.
    const stale = await done(c.marker.token, c.box.id, null);
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ errors: [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, params: { byLabel: 'Test 2', kind: 'done' } }] });

    // Read after the mark: done already, nothing new.
    const known = await done(c.marker.token, c.box.id, mark.id);
    expect(known.statusCode).toBe(200);
    expect((known.json() as ICompletionEvent).id).toBe(mark.id);

    // Reopened, then a mark queued on the phone before: the reopening stands.
    const reopened = (await reopen(c.manager.token, c.box.id, mark.id)).json() as ICompletionEvent;
    const queued = await done(c.marker.token, c.box.id, mark.id);
    expect(queued.statusCode).toBe(409);
    expect(queued.json()).toMatchObject({ errors: [{ params: { byLabel: 'Test 2', kind: 'reopened' } }] });
    expect(await progressOf(c.box.id)).toBe(0);

    // Against the reopening: marked again, the history keeps every pass.
    expect((await done(c.marker.token, c.box.id, reopened.id)).statusCode).toBe(201);
    const history = (await call(c.reader.token, 'GET', `/worksite-tasks/${c.box.id}/completions`)).json() as ICompletionEvent[];
    expect(history.map((event) => [event.kind, event.byLabel, event.reason])).toEqual([
      ['done', 'Test 1', null],
      ['reopened', 'Test 2', 'Panneau tombé'],
      ['done', 'Test 2', null],
    ]);
  });

  // Provisional decision (docs/27, tech lead): only a real event other than the one read stops a write.
  // Changing it is a decision of its own — this test says so.
  it('lets a basedOn naming an event the task never had through, the task having none', async () => {
    const c = await aCompany();
    expect(codes(await reopen(c.manager.token, c.box.id, randomUUID()))).toEqual([`id:${PROGRESS_ERRORS.notDone}`]);
    expect((await done(c.marker.token, c.box.id, randomUUID())).statusCode).toBe(201);
    // With an event, the same unknown basedOn is stale.
    expect((await done(c.marker.token, c.box.id, randomUUID())).statusCode).toBe(409);
  });

  it('takes one of two marks sent at once against the same event, and refuses the other', async () => {
    const c = await aCompany();
    for (let round = 0; round < ROUNDS; round++) {
      const task = await c.task(c.first.id, `Ligne ${round}`);
      const answers = await atOnce([() => done(c.marker.token, task.id, null), () => done(c.manager.token, task.id, null)]);
      const statuses = answers.map((answer) => (answer.status === 'fulfilled' ? answer.value.statusCode : 0)).sort();
      expect(statuses).toEqual([201, 409]);
      expect(await h.base.taskCompletion.count({ where: { taskId: task.id } })).toBe(1);
    }
  });

  it('marks nothing but a lowest box: a measured task, a control, a parent, a completed worksite are refused', async () => {
    const c = await aCompany();
    expect(codes(await done(c.marker.token, c.measured.id, null))).toEqual([`id:${PROGRESS_ERRORS.measured}`]);
    expect(codes(await done(c.marker.token, c.control.id, null))).toEqual([`id:${PROGRESS_ERRORS.controlByCheck}`]);
    expect(codes(await done(c.marker.token, c.parent.id, null))).toEqual([`id:${PLAN_EDIT_ERRORS.taskHasChildren}`]);
    const mark = (await done(c.manager.token, c.box.id, null)).json() as ICompletionEvent;
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const closed = await done(c.marker.token, (await c.task(c.first.id, 'Tard')).id, null);
    expect(closed.statusCode).toBe(409);
    expect(codes(closed)).toEqual([`id:${PLAN_EDIT_ERRORS.worksiteCompleted}`]);
    expect(codes(await reopen(c.manager.token, c.box.id, mark.id))).toEqual([`id:${PLAN_EDIT_ERRORS.worksiteCompleted}`]);
    expect(await h.base.taskCompletion.count({ where: { taskId: { in: [c.measured.id, c.control.id, c.parent.id] } } })).toBe(0);
  });

  describe('a percentage still entered by PATCH …/progress (provisional, until step 4)', () => {
    it('marks the box at 100 as done does: one event by the caller, the same in the history as a mark', async () => {
      const c = await aCompany();
      const entered = await c.task(c.first.id, 'Nettoyage', { progress: 40, requalify: true });
      expect((await percentage(c.marker.token, entered.id, 100, 40)).statusCode).toBe(204);
      expect((await done(c.marker.token, c.box.id, null)).statusCode).toBe(201);

      const history = async (taskId: string) => (await call(c.reader.token, 'GET', `/worksite-tasks/${taskId}/completions`)).json() as ICompletionEvent[];
      const [byPercentage] = await history(entered.id);
      const [byMark] = await history(c.box.id);
      expect(byPercentage).toMatchObject({ kind: 'done', byLabel: byMark!.byLabel, reason: null });
      expect(await h.base.taskCompletion.findFirstOrThrow({ where: { taskId: entered.id } })).toMatchObject({ byId: c.marker.id, clientId: null });
      expect(await h.base.worksiteTask.findUniqueOrThrow({ where: { id: entered.id } })).toMatchObject({ progress: 100, requalify: false });

      // 100 again changes nothing; the mark sent against it says it is done already.
      expect((await percentage(c.marker.token, entered.id, 100)).statusCode).toBe(204);
      expect((await done(c.marker.token, entered.id, byPercentage!.id)).statusCode).toBe(200);
      expect(await h.base.taskCompletion.count({ where: { taskId: entered.id } })).toBe(1);
    });

    it('refuses lowering a box done — 410 manualRemoved, nothing changed — which reopening does, saying why', async () => {
      const c = await aCompany();
      const mark = (await done(c.marker.token, c.box.id, null)).json() as ICompletionEvent;
      for (const lower of [99, 40, 0]) {
        const answer = await percentage(c.manager.token, c.box.id, lower);
        expect(answer.statusCode).toBe(410);
        expect(codes(answer)).toEqual([`progress:${PROGRESS_ERRORS.manualRemoved}`]);
      }
      expect(await progressOf(c.box.id)).toBe(100);
      expect(await h.base.taskCompletion.count({ where: { taskId: c.box.id } })).toBe(1);
      expect((await reopen(c.manager.token, c.box.id, mark.id)).statusCode).toBe(201);
    });

    it('takes over a task found at 100 with no mark, and refuses lowering it — 410, reopening says why', async () => {
      const c = await aCompany();
      const before = await c.task(c.first.id, 'Ancienne saisie', { progress: 100 });
      const answer = await percentage(c.marker.token, before.id, 40);
      expect(answer.statusCode).toBe(410);
      expect(codes(answer)).toEqual([`progress:${PROGRESS_ERRORS.manualRemoved}`]);
      expect(await progressOf(before.id)).toBe(100);
      const [takenOver] = (await call(c.reader.token, 'GET', `/worksite-tasks/${before.id}/completions`)).json() as ICompletionEvent[];
      expect(takenOver).toMatchObject({ kind: 'done', byLabel: null });
      // Lowered again: the same 410, and still the one mark taken over — never a second.
      const again = await percentage(c.marker.token, before.id, 20);
      expect(again.statusCode).toBe(410);
      expect(codes(again)).toEqual([`progress:${PROGRESS_ERRORS.manualRemoved}`]);
      expect(await progressOf(before.id)).toBe(100);
      expect(await h.base.taskCompletion.count({ where: { taskId: before.id } })).toBe(1);
      expect((await reopen(c.manager.token, before.id, takenOver!.id)).statusCode).toBe(201);
      expect(await progressOf(before.id)).toBe(0);
    });

    it('writes 1 to 99 on a box not done as « to requalify », and 0 as nothing more', async () => {
      const c = await aCompany();
      expect((await percentage(c.marker.token, c.box.id, 0)).statusCode).toBe(204);
      expect(await h.base.worksiteTask.findUniqueOrThrow({ where: { id: c.box.id } })).toMatchObject({ progress: 0, requalify: false });
      expect((await percentage(c.marker.token, c.box.id, 60, 0)).statusCode).toBe(204);
      expect(await h.base.worksiteTask.findUniqueOrThrow({ where: { id: c.box.id } })).toMatchObject({ progress: 60, requalify: true });
      expect(await h.base.taskCompletion.count({ where: { taskId: c.box.id } })).toBe(0);
    });

    it('keeps its refusals: a value read since changed, a measured task, a completed worksite', async () => {
      const c = await aCompany();
      await h.base.worksiteTask.update({ where: { id: c.box.id }, data: { progress: 20 } });
      expect((await percentage(c.marker.token, c.box.id, 100, 10)).statusCode).toBe(409);
      expect((await percentage(c.marker.token, c.measured.id, 100)).statusCode).toBe(400);
      await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
      expect((await percentage(c.marker.token, c.box.id, 100)).statusCode).toBe(409);
      expect(await h.base.taskCompletion.count({ where: { taskId: { in: [c.box.id, c.measured.id] } } })).toBe(0);
    });

    it('takes one mark of a percentage at 100 and a mark sent at once: the same lock', async () => {
      const c = await aCompany();
      for (let round = 0; round < ROUNDS; round++) {
        const task = await c.task(c.first.id, `Ligne ${round}`);
        await atOnce([() => percentage(c.marker.token, task.id, 100), () => done(c.manager.token, task.id, null)]);
        expect(await h.base.taskCompletion.count({ where: { taskId: task.id, kind: 'done' } })).toBe(1);
      }
    });
  });

  it('clears the mark « to requalify » with a mark', async () => {
    const c = await aCompany();
    const taken = await c.task(c.first.id, 'Nettoyage', { progress: 40, requalify: true });
    expect((await done(c.marker.token, taken.id, null)).statusCode).toBe(201);
    expect(await h.base.worksiteTask.findUniqueOrThrow({ where: { id: taken.id } })).toMatchObject({ progress: 100, requalify: false });
  });

  it('reopens under its own right only, saying why, a task done — its reason trimmed', async () => {
    const c = await aCompany();
    expect(codes(await reopen(c.manager.token, c.box.id, null))).toEqual([`id:${PROGRESS_ERRORS.notDone}`]);
    const mark = (await done(c.marker.token, c.box.id, null)).json() as ICompletionEvent;

    expect((await reopen(c.marker.token, c.box.id, mark.id)).statusCode).toBe(403);
    expect(codes(await reopen(c.manager.token, c.box.id, mark.id, '   '))).toEqual([`reason:${PROGRESS_ERRORS.reasonRequired}`]);
    const long = await reopen(c.manager.token, c.box.id, mark.id, ` ${'x'.repeat(501)} `);
    expect(long.json()).toMatchObject({ errors: [{ field: 'reason', code: PROGRESS_ERRORS.reasonTooLong, params: { max: 500 } }] });
    expect((await reopen(c.manager.token, c.box.id, mark.id, 'Panneau\u202Etombé')).statusCode).toBe(400);
    expect(await progressOf(c.box.id)).toBe(100);

    const reopened = await reopen(c.manager.token, c.box.id, mark.id, `  ${'x'.repeat(500)}  `);
    expect(reopened.statusCode).toBe(201);
    expect(reopened.json()).toMatchObject({ kind: 'reopened', byLabel: 'Test 2', reason: 'x'.repeat(500) });
    expect(await h.base.worksiteTask.findUniqueOrThrow({ where: { id: c.box.id } })).toMatchObject({ progress: 0, completedAt: null });
    expect(codes(await reopen(c.manager.token, c.box.id, (reopened.json() as ICompletionEvent).id))).toEqual([`id:${PROGRESS_ERRORS.notDone}`]);
  });

  it('answers another worksite’s task, another company’s and an unknown one exactly alike, and wants the rights', async () => {
    const c = await aCompany();
    const stranger = await aCompany();
    for (const id of [c.elsewhere.id, stranger.box.id, randomUUID()]) {
      expect((await done(c.marker.token, id, null)).statusCode).toBe(404);
      expect((await reopen(c.manager.token, id, null)).statusCode).toBe(404);
      expect((await call(c.reader.token, 'GET', `/worksite-tasks/${id}/completions`)).statusCode).toBe(404);
    }
    expect((await done(c.reader.token, c.box.id, null)).statusCode).toBe(403);
    expect(await h.base.taskCompletion.count({ where: { taskId: { in: [c.elsewhere.id, stranger.box.id, c.box.id] } } })).toBe(0);
  });

  it('tells an outside party what happened and when, not who nor why — whatever its role — and nothing of another worksite', async () => {
    const c = await aCompany();
    const mark = (await done(c.marker.token, c.box.id, null)).json() as ICompletionEvent;
    const reopened = (await call(c.manager.token, 'POST', `/worksite-tasks/${c.box.id}/reopen`, { reason: 'Oubli du marquage', basedOn: mark.id })).json() as ICompletionEvent;
    for (const externalRole of Object.values(ExternalRole)) {
      const outside = await h.as(c.organizationId, () =>
        h.users.save(
          User.create({ id: randomUUID(), organizationId: c.organizationId, email: `${randomUUID().slice(0, 8)}@ext.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole }),
        ),
      );
      const profile = await h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.PROGRESS_REOPEN] } });
      await h.base.userAccess.create({
        data: { organizationId: c.organizationId, userId: outside.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } },
      });
      h.access.changed();
      const token = await jwt.signAsync({ sub: outside.id, org: c.organizationId, role: UserRole.WORKER, email: outside.email }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
      const read = await call(token, 'GET', `/worksite-tasks/${c.box.id}/completions`);
      expect(read.statusCode, externalRole).toBe(200);
      expect(read.json()).toEqual([
        { id: reopened.id, kind: 'reopened', at: reopened.at },
        { id: mark.id, kind: 'done', at: mark.at },
      ]);
      expect((await call(token, 'GET', `/worksite-tasks/${c.elsewhere.id}/completions`)).statusCode, externalRole).toBe(404);
    }
    // The company's own reader, with nothing but the worksite, reads both.
    expect((await call(c.reader.token, 'GET', `/worksite-tasks/${c.box.id}/completions`)).json()).toEqual([reopened, mark]);
    expect([reopened.reason, mark.byLabel]).toEqual(['Oubli du marquage', 'Test 1']);
  });

  it('wants basedOn said — a uuid or null — and a key', async () => {
    const c = await aCompany();
    expect((await call(c.marker.token, 'POST', `/worksite-tasks/${c.box.id}/done`, { clientId: randomUUID() })).statusCode).toBe(400);
    expect((await call(c.marker.token, 'POST', `/worksite-tasks/${c.box.id}/done`, { clientId: randomUUID(), basedOn: 'x' })).statusCode).toBe(400);
    expect((await call(c.marker.token, 'POST', `/worksite-tasks/${c.box.id}/done`, { basedOn: null })).statusCode).toBe(400);
    expect(await h.base.taskCompletion.count({ where: { taskId: c.box.id } })).toBe(0);
  });

  it('reads the box with the plan: its latest event, who marked it, where its progress comes from', async () => {
    const c = await aCompany();
    const mark = (await done(c.marker.token, c.box.id, null)).json() as ICompletionEvent;
    await h.base.quantityEntry.create({
      data: {
        organizationId: c.organizationId,
        worksiteId: c.first.id,
        taskContractItemId: (await h.base.taskContractItem.findFirstOrThrow({ where: { taskId: c.measured.id } })).id,
        doneOn: new Date('2026-12-01T00:00:00Z'),
        quantity: 4,
        enteredById: c.marker.id,
      },
    });
    const tree = await h.as(c.organizationId, () => new WorksitePlanRepository(h.prisma).findTree(c.first.id));
    const byId = Object.fromEntries(tree.map((task) => [task.id, task]));
    expect(byId[c.box.id]).toMatchObject({ progressBy: 'done', progress: 100, doneAt: mark.at, doneByLabel: 'Test 1', completionId: mark.id, measure: null });
    expect(byId[c.measured.id]).toMatchObject({ progressBy: 'quantities', measure: { planned: 10, done: 4, unit: 't' }, completionId: null });
    expect(byId[c.control.id]).toMatchObject({ progressBy: 'control' });
    // Deprecated, still sent: the phone apps already installed read it (docs/27, step 4 removes it).
    expect(byId[c.measured.id]?.progressFromQuantities).toBe(true);
    expect(byId[c.box.id]?.progressFromQuantities).toBe(false);
    expect(byId[c.parent.id]).toMatchObject({ progressBy: 'children' });

    // « My worksites », where the web marks it from: the same box.
    const [mine] = await h.as(c.organizationId, () =>
      new WorksiteTeamRepository(h.prisma, new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant))).findVisible({ worksiteIds: 'all', id: c.first.id }),
    );
    const listed = Object.fromEntries(mine!.tasks.map((task) => [task.id, task]));
    expect(listed[c.box.id]).toMatchObject({ progressBy: 'done', doneAt: mark.at, doneByLabel: 'Test 1', completionId: mark.id });
    expect(listed[c.measured.id]).toMatchObject({ progressBy: 'quantities', measure: { planned: 10, done: 4, unit: 't' }, progressFromQuantities: true });
  });
});
