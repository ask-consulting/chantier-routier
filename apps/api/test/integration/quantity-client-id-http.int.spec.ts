import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, QUANTITY_ERRORS, UserRole, type IQuantityEntry } from '@chantia/shared';
import { RecordQuantityHandler } from '../../src/app/contract/application/contract.handlers';
import { CONTRACT_PORT } from '../../src/app/contract/domain/contract.port';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import { ContractController } from '../../src/app/contract/presentation/contract.controller';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness } from './harness';

const SECRET = 'test-only-secret-for-the-quantity-key-spec-1f9b';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };

/**
 * A quantity sent from a phone's queue is recorded once (IRecordQuantity),
 * through HTTP with the real guards, the tenant filter and Postgres: sent
 * again, the same entry comes back (200); twice at once, one entry; the key
 * used for another request, 409 — and never another company's entry.
 */
describe('a quantity sent again under its key, through HTTP', () => {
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
      controllers: [ContractController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: CONTRACT_PORT, useValue: new ContractRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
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
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with a worksite, a task, two items shared on it, and two foremen recording quantities. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const task = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: site.id, level: 'task', label: 'Bordures', sortOrder: 1 } });
    const share = async (number: string) => {
      const item = await h.base.contractItem.create({
        data: { organizationId, worksiteId: site.id, number, label: `Article ${number}`, unit: 'ml', unitPrice: 1_000n, contractQuantity: 1000, position: Number(number) },
      });
      return h.base.taskContractItem.create({ data: { organizationId, taskId: task.id, contractItemId: item.id, plannedQuantity: 100 } });
    };
    const [first, second] = [await share('1'), await share('2')];
    const foreman = async (index: number) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.QUANTITY_RECORD] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    return { organizationId, site, task, first, second, one: await foreman(1), other: await foreman(2) };
  }

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
  const post = (token: string, shareId: string, payload: object) =>
    app.inject({ method: 'POST', url: `/task-contract-items/${shareId}/quantities`, headers: { authorization: `Bearer ${token}` }, payload });
  const entries = (shareId: string) => h.base.quantityEntry.count({ where: { taskContractItemId: shareId } });
  const codes = (reply: { json: () => unknown }) => (reply.json() as Refusal).errors.map((error) => error.code);

  it('records once, and gives the same entry back when sent again — 201, then 200 — the progress counted once', async () => {
    const c = await aCompany();
    const sent = { doneOn: today, quantity: 40, clientId: randomUUID() };
    const first = await post(c.one, c.first.id, sent);
    expect(first.statusCode).toBe(201);
    const again = await post(c.one, c.first.id, sent);
    expect(again.statusCode).toBe(200);
    expect((again.json() as IQuantityEntry).id).toBe((first.json() as IQuantityEntry).id);
    expect(await entries(c.first.id)).toBe(1);
    // 40 of 100 planned on the first item, nothing on the second: counted once.
    expect((await h.base.worksiteTask.findUniqueOrThrow({ where: { id: c.task.id } })).progress).toBe(20);
  });

  it('records one entry when the same request is sent twice at once', async () => {
    const c = await aCompany();
    const sent = { doneOn: today, quantity: 10, clientId: randomUUID() };
    const results = await atOnce([() => post(c.one, c.first.id, sent), () => post(c.one, c.first.id, sent)]);
    expect(results.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0)).sort()).toEqual([200, 201]);
    expect(await entries(c.first.id)).toBe(1);
  });

  it('refuses the key for another body, another share or another author — 409 clientIdTaken, nothing of the entry sent', async () => {
    const c = await aCompany();
    const sent = { doneOn: today, quantity: 10, clientId: randomUUID() };
    expect((await post(c.one, c.first.id, sent)).statusCode).toBe(201);
    for (const refused of [await post(c.one, c.first.id, { ...sent, quantity: 11 }), await post(c.one, c.second.id, sent), await post(c.other, c.first.id, sent)]) {
      expect(refused.statusCode).toBe(409);
      expect(codes(refused)).toEqual([QUANTITY_ERRORS.clientIdTaken]);
      expect(refused.json()).not.toHaveProperty('id');
    }
    expect(await entries(c.first.id)).toBe(1);
    expect(await entries(c.second.id)).toBe(0);
  });

  it('gives the entry back once the worksite is completed — the replay comes before the business checks', async () => {
    const c = await aCompany();
    const sent = { doneOn: today, quantity: 10, clientId: randomUUID() };
    expect((await post(c.one, c.first.id, sent)).statusCode).toBe(201);
    await h.base.worksite.update({ where: { id: c.site.id }, data: { status: 'completed' } });
    expect((await post(c.one, c.first.id, sent)).statusCode).toBe(200);
    // A new key, on the completed worksite: refused as before.
    expect((await post(c.one, c.first.id, { ...sent, clientId: randomUUID() })).statusCode).toBe(409);
  });

  it('keeps each company’s keys apart: the same key in another company is another entry', async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const clientId = randomUUID();
    expect((await post(mine.one, mine.first.id, { doneOn: today, quantity: 10, clientId })).statusCode).toBe(201);
    const other = await post(theirs.one, theirs.first.id, { doneOn: today, quantity: 10, clientId });
    expect(other.statusCode).toBe(201);
    expect(await entries(theirs.first.id)).toBe(1);
  });

  it('records every send without a key, as before', async () => {
    const c = await aCompany();
    for (let send = 0; send < 2; send++) {
      expect((await post(c.one, c.first.id, { doneOn: today, quantity: 5 })).statusCode).toBe(201);
    }
    expect(await entries(c.first.id)).toBe(2);
  });
});
