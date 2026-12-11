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
import { ControlResult, IActivityPage, Permission, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { RecordQuantityHandler } from '../../src/app/contract/application/contract.handlers';
import { CONTRACT_PORT } from '../../src/app/contract/domain/contract.port';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import { ContractController } from '../../src/app/contract/presentation/contract.controller';
import { CONTROL_CHECK_HANDLERS } from '../../src/app/control-checks/application/control-check.handlers';
import { CONTROL_CHECK_PORT } from '../../src/app/control-checks/domain/control-check.port';
import { ControlCheckRepository } from '../../src/app/control-checks/infrastructure/control-check.repository';
import { ControlCheckController } from '../../src/app/control-checks/presentation/control-check.controller';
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
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-activity-controls-spec-2a77';
const ISSUER = 'chantia-identity';

/**
 * A check and a quantity tell the feed in their own transaction (docs/26 §2):
 * the result and how many photos, never the comment; how much of which
 * contract line, where, never a price nor the note.
 */
describe('checks and quantities in the activity feed, through HTTP', () => {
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
      controllers: [ControlCheckController, ContractController, ActivityController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: CONTROL_CHECK_PORT, useValue: new ControlCheckRepository(h.prisma) },
        { provide: CONTRACT_PORT, useValue: new ContractRepository(h.prisma) },
        { provide: FILE_STORE, useValue: { signedLink: async (fileId: string) => ({ url: `https://files.test/${fileId}`, expiresAt: '2026-12-07T10:05:00.000Z' }) } },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(feedPrisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(feedPrisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...CONTROL_CHECK_HANDLERS,
        RecordQuantityHandler,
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
  const status = (reply: PromiseSettledResult<{ statusCode: number }>) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());

  /** A worksite with a control line and a measured line sharing a contract item; a foreman doing both, a looker, a reader of the contract. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }]);
    const worksite = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const control = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, level: 'task', sortOrder: 1, label: 'Essai de plaque', isControl: true } });
    const measured = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, level: 'task', sortOrder: 2, label: 'Bordures' } });
    const item = await h.base.contractItem.create({
      data: { organizationId, worksiteId: worksite.id, number: '4', label: 'Bordures T2', unit: 'ml', unitPrice: 23_500n, contractQuantity: 1000, position: 4 },
    });
    const share = await h.base.taskContractItem.create({ data: { organizationId, taskId: measured.id, contractItemId: item.id, plannedQuantity: 500 } });
    const token = (id: string) => jwt.signAsync({ sub: id, org: organizationId, role: UserRole.FOREMAN, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return { id: account.id, token: await token(account.id) };
    };
    const foreman = await holding(1, [Permission.PROGRESS_RECORD, Permission.QUANTITY_RECORD]);
    const looker = await holding(2, []);
    const reader = await holding(3, [Permission.CONTRACT_READ]);
    const photo = () =>
      h.base.storedFile.create({
        data: { organizationId, worksiteId: worksite.id, storageKey: `${organizationId}/${randomUUID()}`, kind: 'control_photo', contentType: 'image/jpeg', size: 1000, originalName: 'p.jpg', uploadedById: foreman.id },
      });
    return { worksite, control, measured, item, share, foreman, looker, reader, photo };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;
  const check = (c: Company, payload: object) => call(c.foreman.token, 'POST', `/worksite-tasks/${c.control.id}/control-checks`, payload);
  const checkBody = (photoFileIds: string[], over: object = {}) => ({
    result: ControlResult.REFUSED,
    comment: 'Fissure au PK 3, reprendre',
    photoFileIds,
    checkedAt: new Date(Date.now() - 60_000).toISOString(),
    clientId: randomUUID(),
    ...over,
  });
  const quantity = (c: Company, payload: object) => call(c.foreman.token, 'POST', `/task-contract-items/${c.share.id}/quantities`, payload);
  const feed = async (c: Company, token: string, kind: string) =>
    ((await call(token, 'GET', `/worksites/${c.worksite.id}/activity?limit=50`)).json() as IActivityPage).items.filter((item) => item.kind === kind);

  it('tells a check: its result and how many photos, on its line, by whom — never the comment', async () => {
    const c = await aCompany();
    const reply = await check(c, checkBody([(await c.photo()).id, (await c.photo()).id]));
    expect(reply.statusCode).toBe(201);
    const items = await feed(c, c.looker.token, 'control.checked');
    expect(items).toEqual([
      expect.objectContaining({
        params: { result: ControlResult.REFUSED, photoCount: 2 },
        task: { id: c.control.id, label: 'Essai de plaque' },
        subjectLabel: null,
        actor: expect.objectContaining({ id: c.foreman.id }),
      }),
    ]);
    expect(JSON.stringify(items)).not.toMatch(/Fissure|reprendre|comment/i);
  });

  it('tells a quantity: how much of which contract line, where, on which task — never a price nor the note; the line opened under contract:read', async () => {
    const c = await aCompany();
    const reply = await quantity(c, { doneOn: today, quantity: 120, pkStartM: 1200, pkEndM: 1320, note: 'Côté droit, après la pluie', clientId: randomUUID() });
    expect(reply.statusCode).toBe(201);
    for (const viewer of [c.looker, c.reader]) {
      const items = await feed(c, viewer.token, 'quantity.recorded');
      expect(items).toEqual([
        expect.objectContaining({
          params: { quantity: 120, unit: 'ml', pkStartM: 1200, pkEndM: 1320 },
          task: { id: c.measured.id, label: 'Bordures' },
          subjectLabel: 'Bordures T2',
          subjectId: viewer === c.reader ? c.item.id : null,
          actor: expect.objectContaining({ id: c.foreman.id }),
        }),
      ]);
      expect(JSON.stringify(items)).not.toMatch(/23500|pluie|droit|note|price/i);
    }
  });

  it('writes one line for a check or a quantity sent again under its key — even twice at once', async () => {
    const c = await aCompany();
    for (let round = 0; round < ROUNDS; round += 1) {
      const sentCheck = checkBody([(await c.photo()).id]);
      expect((await atOnce([() => check(c, sentCheck), () => check(c, sentCheck)])).map(status).sort()).toEqual([200, 201]);
      expect((await check(c, sentCheck)).statusCode).toBe(200);
      const sentQuantity = { doneOn: today, quantity: 10, clientId: randomUUID() };
      expect((await atOnce([() => quantity(c, sentQuantity), () => quantity(c, sentQuantity)])).map(status).sort()).toEqual([200, 201]);
      expect((await quantity(c, sentQuantity)).statusCode).toBe(200);
    }
    expect(await feed(c, c.looker.token, 'control.checked')).toHaveLength(ROUNDS);
    expect(await feed(c, c.looker.token, 'quantity.recorded')).toHaveLength(ROUNDS);
  });

  it('reads twenty quantities and their authors’ names at the cost of one', async () => {
    const cost = async (count: number) => {
      const c = await aCompany();
      for (let i = 0; i < count; i += 1) {
        await quantity(c, { doneOn: today, quantity: 1, clientId: randomUUID() });
      }
      reads = 0;
      const items = await feed(c, c.reader.token, 'quantity.recorded');
      expect(items.filter((item) => item.actor !== null)).toHaveLength(count);
      return reads;
    };
    expect(await cost(20)).toBe(await cost(1));
  });
});
