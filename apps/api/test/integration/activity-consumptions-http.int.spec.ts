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
import { IActivityPage, IMaterialConsumption, IRecordConsumption, Permission, siteToday, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { CONSUMPTION_HANDLERS } from '../../src/app/consumption/application/consumption.handlers';
import { CONSUMPTION_PORT } from '../../src/app/consumption/domain/consumption.port';
import { ConsumptionRepository } from '../../src/app/consumption/infrastructure/consumption.repository';
import { ConsumptionController } from '../../src/app/consumption/presentation/consumption.controller';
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
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-activity-consumptions-spec-3d92';
const ISSUER = 'chantia-identity';

/** A line of consumption recorded, or corrected, tells the feed in its own transaction (docs/26 §2): how much of what, on which task — never a price. */
describe('consumptions in the activity feed, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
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
      controllers: [ConsumptionController, ActivityController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: CONSUMPTION_PORT, useValue: new ConsumptionRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(feedPrisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(feedPrisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...CONSUMPTION_HANDLERS,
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

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const task = (label: string, parentId: string | null = null) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, parentId, level: parentId ? 'subtask' : 'task', label, sortOrder: 1 } });
    const base = await task('Couche de base');
    const parent = await task('Bordures');
    await task('Bordures T2', parent.id);
    const token = (id: string, role: UserRole) => jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ] } });
    await h.base.userAccess.deleteMany({ where: { userId: accounts[1]!.id } });
    await h.base.userAccess.create({ data: { organizationId, userId: accounts[1]!.id, profileId: profile.id, allWorksites: true } });
    h.access.changed();
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    // The whole team sees the feed (docs/26 §1).
    const looker = { id: accounts[1]!.id, token: await token(accounts[1]!.id, UserRole.FOREMAN) };
    const catalog = await h.base.catalogMaterial.findFirstOrThrow({ orderBy: { sortOrder: 'asc' }, include: { translations: true } });
    const category = await h.base.materialCategory.findFirstOrThrow();
    const own = await h.base.material.create({ data: { organizationId, categoryId: category.id, label: 'Grave locale', unit: catalog.unit } });
    return { organizationId, worksite, base, parent, admin, looker, catalog, own };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;
  const asked = (c: Company, over: Partial<IRecordConsumption> = {}): IRecordConsumption => ({
    clientId: randomUUID(),
    taskId: c.base.id,
    materialId: c.catalog.id,
    quantity: 12.5,
    usedOn: siteToday(new Date()),
    ...over,
  });
  const record = (c: Company, body: IRecordConsumption) => call(c.admin.token, 'POST', `/worksites/${c.worksite.id}/material-consumptions`, body);
  const linesIn = async (c: Company, token = c.admin.token) =>
    ((await call(token, 'GET', `/worksites/${c.worksite.id}/activity?limit=50`)).json() as IActivityPage).items.filter((item) => item.kind === 'consumption.recorded');
  const status = (reply: PromiseSettledResult<{ statusCode: number }>) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0);

  it('tells a line: how much of which material, on which task, by whom — the catalog’s word or the company’s own', async () => {
    const c = await aCompany();
    expect((await record(c, asked(c))).statusCode).toBe(201);
    expect((await record(c, asked(c, { materialId: c.own.id, quantity: 3 }))).statusCode).toBe(201);
    const french = c.catalog.translations.find((one) => one.locale === 'fr')!.label;
    const items = await linesIn(c, c.looker.token);
    expect(items).toEqual([
      expect.objectContaining({ subjectLabel: 'Grave locale', params: { quantity: 3, unit: c.catalog.unit }, task: { id: c.base.id, label: 'Couche de base' }, actor: expect.objectContaining({ id: c.admin.id }) }),
      expect.objectContaining({ subjectLabel: french, params: { quantity: 12.5, unit: c.catalog.unit }, task: { id: c.base.id, label: 'Couche de base' } }),
    ]);
  });

  it('writes one line for a line sent again under its key — even twice at once — and none for a refused one', async () => {
    const c = await aCompany();
    const once = asked(c);
    expect((await record(c, once)).statusCode).toBe(201);
    expect((await record(c, once)).statusCode).toBe(200);
    for (let round = 0; round < ROUNDS; round += 1) {
      const twice = asked(c);
      const replies = await atOnce([() => record(c, twice), () => record(c, twice)]);
      expect(replies.map(status).sort()).toEqual([200, 201]);
    }
    expect((await record(c, asked(c, { taskId: c.parent.id }))).statusCode).toBe(409);
    expect(await linesIn(c)).toHaveLength(1 + ROUNDS);
  });

  it('tells a correction as its new line, once; a cancelling tells nothing', async () => {
    const c = await aCompany();
    const old = (await record(c, asked(c))).json() as IMaterialConsumption;
    const correction = asked(c, { quantity: 10 });
    const both = await atOnce([
      () => call(c.admin.token, 'POST', `/material-consumptions/${old.id}/replace`, correction),
      () => call(c.admin.token, 'POST', `/material-consumptions/${old.id}/replace`, correction),
    ]);
    // The loser finds the line replaced already: 409, and nothing told.
    expect(both.map(status).sort()).toEqual([201, 409]);
    const fresh = (await record(c, asked(c, { quantity: 1 }))).json() as IMaterialConsumption;
    expect((await call(c.admin.token, 'POST', `/material-consumptions/${fresh.id}/cancel`)).statusCode).toBe(200);
    expect((await linesIn(c)).map((item) => item.params)).toEqual([
      { quantity: 1, unit: c.catalog.unit },
      { quantity: 10, unit: c.catalog.unit },
      { quantity: 12.5, unit: c.catalog.unit },
    ]);
  });

  it('reads thirty lines, and their authors’ names, at the cost of one', async () => {
    const cost = async (count: number) => {
      const c = await aCompany();
      for (let i = 0; i < count; i += 1) {
        await record(c, asked(c));
      }
      reads = 0;
      const items = await linesIn(c, c.looker.token);
      expect(items.filter((item) => item.actor !== null)).toHaveLength(count);
      return reads;
    };
    expect(await cost(30)).toBe(await cost(1));
  });
});
