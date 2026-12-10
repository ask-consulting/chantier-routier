import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTROL_ERRORS, ControlResult, Permission, PROGRESS_ERRORS, UserRole, type IControlCheck, type IWorksiteTask } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { CONTROL_CHECK_HANDLERS } from '../../src/app/control-checks/application/control-check.handlers';
import { CONTROL_CHECK_PORT } from '../../src/app/control-checks/domain/control-check.port';
import { ControlCheckRepository } from '../../src/app/control-checks/infrastructure/control-check.repository';
import { ControlCheckController } from '../../src/app/control-checks/presentation/control-check.controller';
import { FILE_STORE } from '../../src/app/files/domain/file.ports';
import { UpdateTaskProgressHandler } from '../../src/app/planning/application/worksite-team.handlers';
import { WORKSITE_PLAN_REPOSITORY_PORT } from '../../src/app/planning/domain/ports/worksite-plan-repository.port';
import { WORKSITE_TEAM_PORT } from '../../src/app/planning/domain/ports/worksite-team.port';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { WorksiteTaskController } from '../../src/app/planning/presentation/controllers/worksite-plan.controller';
import { EnterTaskPercentageHandler } from '../../src/app/progress/application/completion.handlers';
import { COMPLETION_PORT } from '../../src/app/progress/domain/completion.port';
import { CompletionRepository } from '../../src/app/progress/infrastructure/completion.repository';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness } from './harness';

const SECRET = 'test-only-secret-for-the-control-checks-spec-41d9';
const ISSUER = 'chantia-identity';
const DAY = 86_400_000;

type Refusal = { errors: { field: string; code: string }[] };
const codes = (body: unknown) => (body as Refusal).errors.map((error) => error.code);

/**
 * The controls of a task through HTTP (docs/02 §3.7): the real guards, the
 * real repositories through the tenant filter, the real error filter. Only
 * the photo links are stand-ins.
 */
describe('the controls of a task, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const files = { signedLink: async (fileId: string) => ({ url: `https://files.test/${fileId}`, expiresAt: '2026-12-07T10:05:00.000Z' }) };

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [ControlCheckController, WorksiteTaskController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: CONTROL_CHECK_PORT, useValue: new ControlCheckRepository(h.prisma) },
        { provide: WORKSITE_PLAN_REPOSITORY_PORT, useValue: new WorksitePlanRepository(h.prisma) },
        { provide: WORKSITE_TEAM_PORT, useValue: {} },
        { provide: FILE_STORE, useValue: files },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...CONTROL_CHECK_HANDLERS,
        UpdateTaskProgressHandler,
        // A percentage is written through the box, under its lock (docs/27).
        { provide: COMPLETION_PORT, useValue: new CompletionRepository(h.prisma) },
        EnterTaskPercentageHandler,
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

  /** A company with two worksites; a foreman and a reader on the first only. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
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
      return { id: account.id, token: await token(account.id, UserRole.WORKER) };
    };
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    const foreman = await holding(1, [Permission.PROGRESS_RECORD]);
    const reader = await holding(2, []);
    const photo = (uploadedById = foreman.id, worksiteId = first.id, kind = 'control_photo') =>
      h.base.storedFile.create({
        data: { organizationId, worksiteId, storageKey: `${organizationId}/${randomUUID()}`, kind, contentType: 'image/jpeg', size: 1000, originalName: 'p.jpg', uploadedById },
      });
    const task = (isControl = true, worksiteId = first.id, progress = 0) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId, level: 'task', sortOrder: 1, label: `Essai ${randomUUID().slice(0, 4)}`, isControl, progress } });
    return { organizationId, first, second, admin, foreman, reader, photo, task };
  }

  const post = (token: string, taskId: string, payload: object) =>
    app.inject({ method: 'POST', url: `/worksite-tasks/${taskId}/control-checks`, headers: { authorization: `Bearer ${token}` }, payload });
  const history = (token: string, taskId: string) =>
    app.inject({ method: 'GET', url: `/worksite-tasks/${taskId}/control-checks`, headers: { authorization: `Bearer ${token}` } });
  const patch = (token: string, taskId: string, payload: object) =>
    app.inject({ method: 'PATCH', url: `/worksite-tasks/${taskId}/progress`, headers: { authorization: `Bearer ${token}` }, payload });
  const body = (photoFileIds: string[], over: Record<string, unknown> = {}) => ({
    result: ControlResult.ACCEPTED,
    comment: null,
    photoFileIds,
    checkedAt: new Date(Date.now() - 60_000).toISOString(),
    clientId: randomUUID(),
    ...over,
  });
  const progressOf = async (taskId: string) => (await h.base.worksiteTask.findUniqueOrThrow({ where: { id: taskId }, select: { progress: true } })).progress;
  const lastCheckOf = async (organizationId: string, worksiteId: string, taskId: string) => {
    const tree = await h.as(organizationId, () => new WorksitePlanRepository(h.prisma).findTree(worksiteId));
    return tree.find((line: IWorksiteTask) => line.id === taskId);
  };

  it('takes an accepted check: the line goes to 100 %, the planning says so, the history gives the photos', async () => {
    const c = await aCompany();
    const line = await c.task();
    const [a, b] = [await c.photo(), await c.photo()];
    const response = await post(c.foreman.token, line.id, body([a.id, b.id]));
    expect(response.statusCode).toBe(201);
    const check = response.json() as IControlCheck;
    expect(check).toMatchObject({ taskId: line.id, result: ControlResult.ACCEPTED, comment: null, clockAdjusted: false, checkedById: c.foreman.id });
    expect(check.photos.map((one) => one.fileId)).toEqual([a.id, b.id]);
    expect(await progressOf(line.id)).toBe(100);
    expect((await lastCheckOf(c.organizationId, c.first.id, line.id))?.lastCheck).toMatchObject({ result: ControlResult.ACCEPTED, photoCount: 2 });

    const read = await history(c.reader.token, line.id);
    expect(read.statusCode).toBe(200);
    expect((read.json() as IControlCheck[]).map((one) => one.id)).toEqual([check.id]);
  });

  it('takes a refusal with its reason: back to 0 %, the latest holds — and refuses one without a reason', async () => {
    const c = await aCompany();
    const line = await c.task(true, c.first.id, 100);
    const silent = await post(c.foreman.token, line.id, body([(await c.photo()).id], { result: ControlResult.REFUSED, comment: '   ' }));
    expect(silent.statusCode).toBe(400);
    expect(codes(silent.json())).toContain(CONTROL_ERRORS.invalid);
    expect(await progressOf(line.id)).toBe(100);

    const refused = await post(c.foreman.token, line.id, body([(await c.photo()).id], { result: ControlResult.REFUSED, comment: 'Plaque sous le seuil' }));
    expect(refused.statusCode).toBe(201);
    expect(await progressOf(line.id)).toBe(0);
    expect((await lastCheckOf(c.organizationId, c.first.id, line.id))?.lastCheck).toMatchObject({ result: ControlResult.REFUSED, comment: 'Plaque sous le seuil' });
  });

  it('gives the same check back for the same request under its key — even twice at once — and 409 for another', async () => {
    const c = await aCompany();
    const line = await c.task();
    const sent = body([(await c.photo()).id]);
    const results = await atOnce([() => post(c.foreman.token, line.id, sent), () => post(c.foreman.token, line.id, sent)]);
    const statuses = results.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0)).sort();
    expect(statuses).toEqual([200, 201]);
    expect(await h.base.controlCheck.count({ where: { taskId: line.id } })).toBe(1);
    // The same key, another time: another request.
    const other = await post(c.foreman.token, line.id, { ...sent, checkedAt: new Date(Date.now() - 120_000).toISOString() });
    expect(other.statusCode).toBe(409);
    expect(codes(other.json())).toEqual([CONTROL_ERRORS.clientIdTaken]);
  });

  it('takes two checks of one line at once one after the other: the progress follows the check the planning shows', async () => {
    const c = await aCompany();
    for (let round = 0; round < 6; round++) {
      const line = await c.task(true, c.first.id, 50);
      const [a, b] = [await c.photo(), await c.photo()];
      const results = await atOnce([
        () => post(c.foreman.token, line.id, body([a.id])),
        () => post(c.foreman.token, line.id, body([b.id], { result: ControlResult.REFUSED, comment: 'Plaque sous le seuil' })),
      ]);
      expect(results.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0))).toEqual([201, 201]);
      const last = (await lastCheckOf(c.organizationId, c.first.id, line.id))?.lastCheck;
      expect(await progressOf(line.id)).toBe(last?.result === ControlResult.ACCEPTED ? 100 : 0);
    }
  });

  it('refuses a line that is no control, and the photos that are not the author’s control photos of this worksite', async () => {
    const c = await aCompany();
    const plain = await c.task(false);
    const notControl = await post(c.foreman.token, plain.id, body([(await c.photo()).id]));
    expect(notControl.statusCode).toBe(400);
    expect(codes(notControl.json())).toEqual([CONTROL_ERRORS.notAControl]);

    const line = await c.task();
    for (const file of [await c.photo(c.admin.id), await c.photo(c.foreman.id, c.second.id), await c.photo(c.foreman.id, c.first.id, 'journal_photo')]) {
      const gone = await post(c.foreman.token, line.id, body([file.id]));
      expect(gone.statusCode).toBe(400);
      expect(codes(gone.json())).toEqual([CONTROL_ERRORS.photoGone]);
    }
    const used = await c.photo();
    expect((await post(c.foreman.token, line.id, body([used.id]))).statusCode).toBe(201);
    const taken = await post(c.foreman.token, line.id, body([used.id]));
    expect(taken.statusCode).toBe(409);
    expect(codes(taken.json())).toEqual([CONTROL_ERRORS.photoTaken]);

    const one = await c.photo();
    expect((await post(c.foreman.token, line.id, body([one.id, one.id]))).statusCode).toBe(400);
    expect((await post(c.foreman.token, line.id, body([]))).statusCode).toBe(400);
    expect((await post(c.foreman.token, line.id, body(Array.from({ length: 7 }, () => randomUUID())))).statusCode).toBe(400);
  });

  it('brings a wrong clock within bounds — never after the reception, eight days before at most — and says so', async () => {
    const c = await aCompany();
    const line = await c.task();
    const ahead = (await post(c.foreman.token, line.id, body([(await c.photo()).id], { checkedAt: new Date(Date.now() + DAY).toISOString() }))).json() as IControlCheck;
    expect(ahead.clockAdjusted).toBe(true);
    expect(Date.parse(ahead.checkedAt)).toBeLessThanOrEqual(Date.parse(ahead.receivedAt));
    const behind = (await post(c.foreman.token, line.id, body([(await c.photo()).id], { checkedAt: new Date(Date.now() - 10 * DAY).toISOString() }))).json() as IControlCheck;
    expect(behind.clockAdjusted).toBe(true);
    expect(Date.parse(behind.receivedAt) - Date.parse(behind.checkedAt)).toBe(8 * DAY);
  });

  it('wants progress:record on the line’s worksite to check — 403 — and answers a line out of reach as nothing', async () => {
    const c = await aCompany();
    const line = await c.task();
    expect((await post(c.reader.token, line.id, body([(await c.photo(c.reader.id)).id]))).statusCode).toBe(403);
    const elsewhere = await c.task(true, c.second.id);
    expect((await post(c.foreman.token, elsewhere.id, body([(await c.photo(c.foreman.id, c.second.id)).id]))).statusCode).toBe(404);
    expect((await history(c.reader.token, elsewhere.id)).statusCode).toBe(404);
    const theirs = await aCompany();
    const foreign = await theirs.task();
    expect((await post(c.admin.token, foreign.id, body([(await c.photo(c.admin.id)).id]))).statusCode).toBe(404);
    expect((await history(c.admin.token, foreign.id)).statusCode).toBe(404);
    expect(await h.base.controlCheck.count({ where: { taskId: { in: [line.id, elsewhere.id, foreign.id] } } })).toBe(0);
  });

  it('takes no progress by hand on a control line — 400 controlByCheck — and checks the value read on the others', async () => {
    const c = await aCompany();
    const control = await c.task();
    const byHand = await patch(c.foreman.token, control.id, { progress: 100 });
    expect(byHand.statusCode).toBe(400);
    expect(codes(byHand.json())).toEqual([PROGRESS_ERRORS.controlByCheck]);
    expect(await progressOf(control.id)).toBe(0);

    const plain = await c.task(false, c.first.id, 40);
    const stale = await patch(c.foreman.token, plain.id, { progress: 60, previousProgress: 30 });
    expect(stale.statusCode).toBe(409);
    expect(codes(stale.json())).toEqual([PROGRESS_ERRORS.progressChanged]);
    expect(await progressOf(plain.id)).toBe(40);
    expect((await patch(c.foreman.token, plain.id, { progress: 60, previousProgress: 40 })).statusCode).toBe(204);
    // Without it, as before.
    expect((await patch(c.foreman.token, plain.id, { progress: 70 })).statusCode).toBe(204);
    expect(await progressOf(plain.id)).toBe(70);
  });
});
