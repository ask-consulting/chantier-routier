import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSUMPTION_ERRORS, ExternalRole, IMaterialConsumption, IRecordConsumption, Permission, siteToday, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { CONSUMPTION_HANDLERS } from '../../src/app/consumption/application/consumption.handlers';
import { CONSUMPTION_PORT } from '../../src/app/consumption/domain/consumption.port';
import { ConsumptionRepository } from '../../src/app/consumption/infrastructure/consumption.repository';
import { ConsumptionController } from '../../src/app/consumption/presentation/consumption.controller';
import { addDays } from '../../src/app/journal/domain/journal-rules';
import { GetTaskMaterialsHandler } from '../../src/app/planning/application/task-materials.handlers';
import { WORKSITE_PLAN_REPOSITORY_PORT } from '../../src/app/planning/domain/ports/worksite-plan-repository.port';
import { TASK_MATERIALS_PORT } from '../../src/app/planning/domain/ports/task-materials.port';
import { TaskMaterialsRepository } from '../../src/app/planning/infrastructure/repositories/task-materials.repository';
import { TaskMaterialsController } from '../../src/app/planning/presentation/controllers/task-materials.controller';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { User } from '../../src/identity/domain/entities/user.entity';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-consumptions-http-spec-7c21';
const ISSUER = 'chantia-identity';

/**
 * What the tasks used of the materials, through HTTP (docs/25): the real
 * guards in their order, the real repository through the tenant filter, the
 * real error filter. A key sent again is the same line; another worksite's
 * task, another company's line, are exactly what nothing is; a line is never
 * changed, only cancelled or replaced, once.
 */
describe('the consumptions, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const today = () => siteToday(new Date());

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [ConsumptionController, TaskMaterialsController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: CONSUMPTION_PORT, useValue: new ConsumptionRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...CONSUMPTION_HANDLERS,
        { provide: TASK_MATERIALS_PORT, useValue: new TaskMaterialsRepository(h.prisma) },
        { provide: WORKSITE_PLAN_REPOSITORY_PORT, useValue: new WorksitePlanRepository(h.prisma) },
        GetTaskMaterialsHandler,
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

  /** A company with two worksites, a lowest task on each and a parent on the first; accounts holding only what is named, on the first worksite. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) => h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress' } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const task = (worksiteId: string, label: string, parentId: string | null = null) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId, parentId, level: parentId ? 'subtask' : 'task', label, sortOrder: 1 } });
    const base = await task(first.id, 'Couche de base');
    const parent = await task(first.id, 'Bordures');
    await task(first.id, 'Bordures T2', parent.id);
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
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    const recorder = await holding(1, [Permission.CONSUMPTION_RECORD]);
    const otherRecorder = await holding(2, [Permission.CONSUMPTION_RECORD]);
    const reader = await holding(3, []);
    const catalog = await h.base.catalogMaterial.findFirstOrThrow({ orderBy: { sortOrder: 'asc' } });
    const category = await h.base.materialCategory.findFirstOrThrow();
    const own = await h.base.material.create({ data: { organizationId, categoryId: category.id, label: 'Grave locale', unit: catalog.unit } });
    const archived = await h.base.material.create({ data: { organizationId, categoryId: category.id, label: 'Ancienne', unit: catalog.unit, deletedAt: new Date() } });
    return { organizationId, first, second, base, parent, elsewhere, admin, recorder, otherRecorder, reader, catalog, own, archived };
  }

  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const codes = (response: { json: () => unknown }) => ((response.json() as { errors?: { field: string; code: string }[] }).errors ?? []).map((error) => `${error.field}:${error.code}`);
  const asked = (c: Awaited<ReturnType<typeof aCompany>>, over: Partial<IRecordConsumption> = {}): IRecordConsumption => ({
    clientId: randomUUID(),
    taskId: c.base.id,
    materialId: c.catalog.id,
    quantity: 12.5,
    usedOn: today(),
    ...over,
  });
  const record = (c: Awaited<ReturnType<typeof aCompany>>, token: string, body: IRecordConsumption, worksiteId = c.first.id) =>
    call(token, 'POST', `/worksites/${worksiteId}/material-consumptions`, body);

  it('records a line once under its key: 201, then 200 with the same line; another body or another author under it is refused', async () => {
    const c = await aCompany();
    const body = asked(c);
    const first = await record(c, c.recorder.token, body);
    expect(first.statusCode).toBe(201);
    const line = first.json() as IMaterialConsumption;
    expect(line).toMatchObject({ clientId: body.clientId, taskId: c.base.id, materialId: c.catalog.id, quantity: 12.5, usedOn: body.usedOn, recordedByLabel: 'Test 1', cancelledAt: null, replacedById: null });

    const again = await record(c, c.recorder.token, body);
    expect(again.statusCode).toBe(200);
    expect((again.json() as IMaterialConsumption).id).toBe(line.id);
    expect(await h.base.materialConsumption.count({ where: { clientId: body.clientId } })).toBe(1);

    expect(codes(await record(c, c.recorder.token, { ...body, quantity: 13 }))).toEqual([`clientId:${CONSUMPTION_ERRORS.clientIdTaken}`]);
    expect(codes(await record(c, c.otherRecorder.token, body))).toEqual([`clientId:${CONSUMPTION_ERRORS.clientIdTaken}`]);
    // One of the company's own, not archived, is as good as the catalog's.
    expect((await record(c, c.recorder.token, asked(c, { materialId: c.own.id }))).statusCode).toBe(201);
  });

  it('records the same key sent twice at once only once — one 201, and the other the same line', async () => {
    const c = await aCompany();
    for (let round = 0; round < ROUNDS; round += 1) {
      const body = asked(c);
      const both = await atOnce([() => record(c, c.recorder.token, body), () => record(c, c.recorder.token, body)]);
      const answers = both.map((one) => (one.status === 'fulfilled' ? one.value : null));
      expect(answers.map((one) => one?.statusCode).sort()).toEqual([200, 201]);
      expect(new Set(answers.map((one) => (one!.json() as IMaterialConsumption).id)).size).toBe(1);
      expect(await h.base.materialConsumption.count({ where: { clientId: body.clientId } })).toBe(1);
    }
  });

  it('answers 404 for a task of another worksite or another company, as for none; 403 without the right; 404 out of scope', async () => {
    const c = await aCompany();
    const other = await aCompany();
    const notYours = `taskId:${CONSUMPTION_ERRORS.notYours}`;
    // A task of another worksite of the company, sent on the first worksite: the task's worksite is what counts.
    const elsewhere = await record(c, c.admin.token, asked(c, { taskId: c.elsewhere.id }));
    expect(elsewhere.statusCode).toBe(404);
    expect(codes(elsewhere)).toEqual([notYours]);
    const theirs = await record(c, c.admin.token, asked(c, { taskId: other.base.id }));
    expect(theirs.statusCode).toBe(404);
    expect(codes(theirs)).toEqual(codes(await record(c, c.admin.token, asked(c, { taskId: randomUUID() }))));
    // Another company's worksite in the address: nothing.
    expect((await record(c, c.admin.token, asked(c), other.first.id)).statusCode).toBe(404);
    // Reading the worksite is not recording on it.
    expect((await record(c, c.reader.token, asked(c))).statusCode).toBe(403);
    // A recorder on the first worksite only: the second is not there for them.
    expect((await record(c, c.recorder.token, asked(c, { taskId: c.elsewhere.id }), c.second.id)).statusCode).toBe(404);
    expect(await h.base.materialConsumption.count({ where: { organizationId: { in: [c.organizationId, other.organizationId] } } })).toBe(0);
  });

  it('refuses a day out of the eight, an unknown or archived material, a task with lines under it, a completed worksite', async () => {
    const c = await aCompany();
    expect(codes(await record(c, c.recorder.token, asked(c, { usedOn: addDays(today(), 1) })))).toEqual([`usedOn:${CONSUMPTION_ERRORS.usedOnOutOfRange}`]);
    expect(codes(await record(c, c.recorder.token, asked(c, { usedOn: addDays(today(), -8) })))).toEqual([`usedOn:${CONSUMPTION_ERRORS.usedOnOutOfRange}`]);
    expect((await record(c, c.recorder.token, asked(c, { usedOn: addDays(today(), -7) }))).statusCode).toBe(201);
    expect(codes(await record(c, c.recorder.token, asked(c, { materialId: randomUUID() })))).toEqual([`materialId:${CONSUMPTION_ERRORS.materialUnknown}`]);
    expect(codes(await record(c, c.recorder.token, asked(c, { materialId: c.archived.id })))).toEqual([`materialId:${CONSUMPTION_ERRORS.materialUnknown}`]);
    expect(codes(await record(c, c.recorder.token, asked(c, { taskId: c.parent.id })))).toEqual([`taskId:${CONSUMPTION_ERRORS.taskHasChildren}`]);
    expect((await record(c, c.recorder.token, asked(c, { quantity: 0 }))).statusCode).toBe(400);
    expect((await record(c, c.recorder.token, asked(c, { quantity: 1.2345 }))).statusCode).toBe(400);
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    expect(codes(await record(c, c.recorder.token, asked(c)))).toEqual([`taskId:${CONSUMPTION_ERRORS.worksiteCompleted}`]);
  });

  it('cancels a line, by anyone who records there: traced, kept in the list; a second cancel is alreadyCancelled', async () => {
    const c = await aCompany();
    const line = (await record(c, c.recorder.token, asked(c))).json() as IMaterialConsumption;
    expect((await call(c.reader.token, 'POST', `/material-consumptions/${line.id}/cancel`)).statusCode).toBe(403);
    const cancelled = await call(c.otherRecorder.token, 'POST', `/material-consumptions/${line.id}/cancel`);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ id: line.id, cancelledByLabel: 'Test 2', replacedById: null });
    expect((cancelled.json() as IMaterialConsumption).cancelledAt).not.toBeNull();
    const again = await call(c.recorder.token, 'POST', `/material-consumptions/${line.id}/cancel`);
    expect(again.statusCode).toBe(409);
    expect(codes(again)).toEqual([`id:${CONSUMPTION_ERRORS.alreadyCancelled}`]);
    const listed = (await call(c.reader.token, 'GET', `/worksites/${c.first.id}/material-consumptions?from=${addDays(today(), -7)}&to=${today()}`)).json() as IMaterialConsumption[];
    expect(listed.map((one) => [one.id, one.cancelledAt !== null])).toEqual([[line.id, true]]);
  });

  it('keeps another company’s line exactly as nothing, and a line of a worksite out of scope too', async () => {
    const c = await aCompany();
    const other = await aCompany();
    const theirs = (await record(other, other.admin.token, asked(other))).json() as IMaterialConsumption;
    const onSecond = (await record(c, c.admin.token, asked(c, { taskId: c.elsewhere.id }), c.second.id)).json() as IMaterialConsumption;
    for (const id of [theirs.id, randomUUID()]) {
      expect((await call(c.admin.token, 'POST', `/material-consumptions/${id}/cancel`)).statusCode).toBe(404);
      expect((await call(c.admin.token, 'POST', `/material-consumptions/${id}/replace`, asked(c))).statusCode).toBe(404);
    }
    expect((await call(c.recorder.token, 'POST', `/material-consumptions/${onSecond.id}/cancel`)).statusCode).toBe(404);
    expect((await h.base.materialConsumption.findUniqueOrThrow({ where: { id: theirs.id } })).cancelledAt).toBeNull();
    expect((await h.base.materialConsumption.findUniqueOrThrow({ where: { id: onSecond.id } })).cancelledAt).toBeNull();
  });

  it('replaces a line in one write, linked; the same request again is 200; the old line replaced already is a refusal', async () => {
    const c = await aCompany();
    const old = (await record(c, c.recorder.token, asked(c))).json() as IMaterialConsumption;
    const correction = asked(c, { quantity: 4, materialId: c.own.id });
    const replaced = await call(c.otherRecorder.token, 'POST', `/material-consumptions/${old.id}/replace`, correction);
    expect(replaced.statusCode).toBe(201);
    const line = replaced.json() as IMaterialConsumption;
    expect(line).toMatchObject({ clientId: correction.clientId, quantity: 4, materialId: c.own.id, cancelledAt: null });
    expect(await h.base.materialConsumption.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ replacedById: line.id, cancelledByLabel: 'Test 2' });

    const again = await call(c.otherRecorder.token, 'POST', `/material-consumptions/${old.id}/replace`, correction);
    expect(again.statusCode).toBe(200);
    expect((again.json() as IMaterialConsumption).id).toBe(line.id);
    expect(codes(await call(c.otherRecorder.token, 'POST', `/material-consumptions/${old.id}/replace`, asked(c)))).toEqual([`id:${CONSUMPTION_ERRORS.alreadyCancelled}`]);
    // The key of a plain record is not a replace's.
    const plain = asked(c);
    await record(c, c.recorder.token, plain);
    expect(codes(await call(c.recorder.token, 'POST', `/material-consumptions/${line.id}/replace`, plain))).toEqual([`clientId:${CONSUMPTION_ERRORS.clientIdTaken}`]);
    // The new line stays on the old one's worksite: a task elsewhere is not there.
    expect(codes(await call(c.admin.token, 'POST', `/material-consumptions/${line.id}/replace`, asked(c, { taskId: c.elsewhere.id })))).toEqual([`taskId:${CONSUMPTION_ERRORS.notYours}`]);
    expect((await h.base.materialConsumption.findUniqueOrThrow({ where: { id: line.id } })).cancelledAt).toBeNull();
  });

  it('replaces a line presented twice at once, under two keys, once — never two live corrections', async () => {
    const c = await aCompany();
    for (let round = 0; round < ROUNDS; round += 1) {
      const old = (await record(c, c.recorder.token, asked(c))).json() as IMaterialConsumption;
      const both = await atOnce([1, 2].map(() => () => call(c.recorder.token, 'POST', `/material-consumptions/${old.id}/replace`, asked(c, { quantity: 3 }))));
      const statuses = both.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0)).sort();
      expect(statuses).toEqual([201, 409]);
      expect(await h.base.materialConsumption.count({ where: { replaces: { id: old.id } } })).toBe(1);
    }
  });

  it('lists a period of 31 days at most, one task’s with taskId, the latest first; refuses a period that is not one', async () => {
    const c = await aCompany();
    const yesterday = (await record(c, c.recorder.token, asked(c, { usedOn: addDays(today(), -1) }))).json() as IMaterialConsumption;
    const now = (await record(c, c.recorder.token, asked(c))).json() as IMaterialConsumption;
    const list = (query: string) => call(c.reader.token, 'GET', `/worksites/${c.first.id}/material-consumptions?${query}`);
    expect(((await list(`from=${addDays(today(), -7)}&to=${today()}`)).json() as IMaterialConsumption[]).map((one) => one.id)).toEqual([now.id, yesterday.id]);
    expect(((await list(`from=${today()}&to=${today()}&taskId=${c.base.id}`)).json() as IMaterialConsumption[]).map((one) => one.id)).toEqual([now.id]);
    expect((await list(`from=${today()}&to=${today()}&taskId=${c.parent.id}`)).json()).toEqual([]);
    for (const query of [`from=${today()}&to=${addDays(today(), -1)}`, `from=${addDays(today(), -31)}&to=${today()}`, `from=x&to=${today()}`, `to=${today()}`, `from=${today()}&to=${today()}&taskId=x`]) {
      expect((await list(query)).statusCode).toBe(400);
    }
    expect((await list(`from=${addDays(today(), -30)}&to=${today()}`)).statusCode).toBe(200);
  });

  it('is not read by an outside party, whatever its role and its profile: 403 on its worksite, 404 elsewhere', async () => {
    const c = await aCompany();
    await record(c, c.recorder.token, asked(c));
    const read = (token: string, worksiteId: string) => call(token, 'GET', `/worksites/${worksiteId}/material-consumptions?from=${today()}&to=${today()}`);
    // Nor what the tasks plan of them.
    const planned = (token: string, worksiteId: string) => call(token, 'GET', `/worksites/${worksiteId}/task-materials`);
    for (const externalRole of Object.values(ExternalRole)) {
      const outside = await h.as(c.organizationId, () =>
        h.users.save(
          User.create({ id: randomUUID(), organizationId: c.organizationId, email: `${randomUUID().slice(0, 8)}@ext.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole }),
        ),
      );
      // Its profile may name more than it can hold: the boundary is the account's, not the profile's.
      const profile = await h.base.accessProfile.create({
        data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.CONSUMPTION_RECORD, Permission.MATERIAL_READ] },
      });
      await h.base.userAccess.create({
        data: { organizationId: c.organizationId, userId: outside.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } },
      });
      h.access.changed();
      const token = await jwt.signAsync({ sub: outside.id, org: c.organizationId, role: UserRole.WORKER, email: outside.email }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
      const refused = await read(token, c.first.id);
      expect(refused.statusCode, externalRole).toBe(403);
      expect(refused.body).not.toContain(c.catalog.id);
      expect((await read(token, c.second.id)).statusCode, externalRole).toBe(404);
      expect([(await planned(token, c.first.id)).statusCode, (await planned(token, c.second.id)).statusCode], externalRole).toEqual([403, 404]);
    }
    // The company's own reader, with nothing but the worksite, still reads it.
    const own = await read(c.reader.token, c.first.id);
    expect(own.statusCode).toBe(200);
    expect(own.json()).toHaveLength(1);
    expect((await planned(c.reader.token, c.first.id)).statusCode).toBe(200);
  });

  it('keeps a task that holds a line, cancelled or not, in the planning', async () => {
    const c = await aCompany();
    const line = (await record(c, c.recorder.token, asked(c))).json() as IMaterialConsumption;
    await call(c.recorder.token, 'POST', `/material-consumptions/${line.id}/cancel`);
    const plan = new WorksitePlanRepository(h.prisma);
    expect(await h.as(c.organizationId, () => plan.deleteLine(c.base.id))).toMatchObject({ kind: 'records' });
    expect(await h.as(c.organizationId, () => plan.deleteAll(c.first.id))).toBe('records');
    expect(await h.base.worksiteTask.count({ where: { id: c.base.id } })).toBe(1);
  });
});
