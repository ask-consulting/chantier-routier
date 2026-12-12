import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ICreatePurchaseOrder, IPurchaseOrder, Permission, PurchaseOrderStatus, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import {
  CancelPurchaseOrderHandler,
  GetPurchaseOrderHandler,
  GetPurchaseOrdersHandler,
  IssuePurchaseOrderHandler,
} from '../../src/app/purchase/application/purchase-order.handlers';
import { PURCHASE_ORDER_PORT } from '../../src/app/purchase/domain/purchase-order.port';
import { PurchaseOrderRepository } from '../../src/app/purchase/infrastructure/purchase-order.repository';
import { PurchaseOrderController } from '../../src/app/purchase/presentation/purchase-order.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-purchase-order-retry-spec-27c0';
const ISSUER = 'chantia-identity';

/**
 * A purchase order sent again under its client key is the same order, with
 * the same number — by a person, or by a browser whose connection was cut and
 * which sends the request several times for one press.
 */
describe('a purchase order sent again (its client key), through HTTP', () => {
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
      controllers: [PurchaseOrderController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: PURCHASE_ORDER_PORT, useValue: new PurchaseOrderRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        IssuePurchaseOrderHandler,
        CancelPurchaseOrderHandler,
        GetPurchaseOrderHandler,
        GetPurchaseOrdersHandler,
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
  const send = (token: string, worksiteId: string, data: ICreatePurchaseOrder) => call(token, 'POST', `/worksites/${worksiteId}/purchase-orders`, data);

  /** Two worksites, an admin, a buyer who sees the prices, one who does not, and one who may only read. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Carrière Ben Arous' } });
    const catalog = await h.base.catalogMaterial.findFirstOrThrow({ orderBy: { sortOrder: 'asc' } });
    const category = await h.base.materialCategory.findFirstOrThrow();
    const own = await h.base.material.create({ data: { organizationId, categoryId: category.id, label: 'Grave locale', unit: catalog.unit } });
    const holding = async (index: number, permissions: Permission[]) => {
      const { id } = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: id } });
      await h.base.userAccess.create({ data: { organizationId, userId: id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return jwt.signAsync({ sub: id, org: organizationId, role: UserRole.FOREMAN, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    const buyer = await holding(1, [Permission.WORKSITE_READ, Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.BUDGET_READ]);
    const orderer = await holding(2, [Permission.WORKSITE_READ, Permission.PURCHASE_READ, Permission.PURCHASE_ORDER]);
    const reader = await holding(3, [Permission.WORKSITE_READ, Permission.PURCHASE_READ]);
    const order = (over: Partial<ICreatePurchaseOrder> = {}): ICreatePurchaseOrder => ({
      clientId: randomUUID(),
      supplierId: supplier.id,
      orderedOn: '2026-12-04',
      expectedOn: '2026-12-08',
      notes: ' Livrer avant 8 h ',
      lines: [
        { materialId: catalog.id, quantity: 12.5, unitPrice: 18_333 },
        { materialId: own.id, quantity: 2.125, unitPrice: 50_000 },
      ],
      ...over,
    });
    const listed = async (worksiteId = first.id) => (await call(buyer, 'GET', `/worksites/${worksiteId}/purchase-orders`)).json() as IPurchaseOrder[];
    /** The last number given this year; null: none yet. */
    const counter = async () => (await h.base.purchaseOrderCounter.findFirst({ where: { organizationId } }))?.last ?? null;
    return { organizationId, first, second, supplier, own, buyer, orderer, reader, order, listed, counter };
  }

  it('names the line of a quantity or a price refused, and writes nothing', async () => {
    const c = await aCompany();
    const [first, second] = c.order().lines as [ICreatePurchaseOrder['lines'][number], ICreatePurchaseOrder['lines'][number]];
    const named = async (lines: ICreatePurchaseOrder['lines']) => {
      const reply = await send(c.buyer, c.first.id, c.order({ lines }));
      return [reply.statusCode, (reply.json() as { errors: { field: string }[] }).errors.map((error) => error.field)];
    };
    expect(await named([first, { ...second, quantity: 100_000_000_000 }])).toEqual([400, ['lines.1.quantity']]);
    expect(await named([{ ...first, unitPrice: -1 }, { ...second, quantity: 0 }])).toEqual([400, ['lines.0.unitPrice', 'lines.1.quantity']]);
    expect(await c.listed()).toEqual([]);
  });

  it('gives back the order issued (200), read back once — with its number, and no other taken', async () => {
    const c = await aCompany();
    const sent = c.order();
    const issued = await send(c.buyer, c.first.id, sent);
    expect(issued.statusCode).toBe(201);
    // The same key in capitals is the same key.
    for (const clientId of [sent.clientId!, sent.clientId!.toUpperCase()]) {
      const again = await send(c.buyer, c.first.id, { ...sent, clientId });
      expect([again.statusCode, again.json()]).toEqual([200, issued.json()]);
    }
    expect(await c.listed()).toEqual([issued.json()]);
    expect(await c.counter()).toBe(1);
  });

  it('gives it back whatever came since: the supplier and a material gone, the order cancelled', async () => {
    const c = await aCompany();
    const sent = c.order();
    const { id } = (await send(c.buyer, c.first.id, sent)).json() as IPurchaseOrder;
    await h.base.supplier.update({ where: { id: c.supplier.id }, data: { deletedAt: new Date() } });
    await h.base.material.update({ where: { id: c.own.id }, data: { deletedAt: new Date() } });
    expect((await call(c.buyer, 'POST', `/purchase-orders/${id}/cancel`, { reason: 'Doublon' })).statusCode).toBe(201);
    const again = await send(c.buyer, c.first.id, sent);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id, status: PurchaseOrderStatus.CANCELLED, cancelReason: 'Doublon' });
    // The same without a key is refused: the supplier is gone.
    expect((await send(c.buyer, c.first.id, { ...sent, clientId: null })).statusCode).toBe(400);
  });

  it('refuses the key for anything else — content, author, worksite: 409 with no id, the order as it was', async () => {
    const c = await aCompany();
    const sent = c.order();
    const issued = (await send(c.buyer, c.first.id, sent)).json() as IPurchaseOrder;
    const [gravel, local] = sent.lines;
    const replies = [
      await send(c.buyer, c.first.id, { ...sent, lines: [gravel!, { ...local!, unitPrice: 50_001 }] }),
      await send(c.buyer, c.first.id, { ...sent, lines: [gravel!, { ...local!, quantity: 2.126 }] }),
      await send(c.buyer, c.first.id, { ...sent, lines: [gravel!] }),
      await send(c.buyer, c.first.id, { ...sent, notes: null }),
      await send(c.orderer, c.first.id, sent),
      await send(c.buyer, c.second.id, sent),
    ];
    for (const reply of replies) {
      expect(reply.statusCode).toBe(409);
      expect(reply.json().errors).toEqual([expect.objectContaining({ field: 'clientId', code: 'purchases.errors.clientIdTaken' })]);
      expect(reply.body).not.toContain(issued.id);
    }
    expect(await c.listed()).toEqual([issued]);
    expect(await c.listed(c.second.id)).toEqual([]);
    expect(await c.counter()).toBe(1);
  });

  it('issues one order, one number, when one press arrives five times — together, or a few milliseconds apart', async () => {
    const c = await aCompany();
    for (let round = 1; round <= ROUNDS; round += 1) {
      const sent = c.order();
      const apart = round % 2 === 0 ? 0 : 3;
      const replies = await atOnce(
        [0, 1, 2, 3, 4].map((place) => async () => {
          await new Promise((resolve) => setTimeout(resolve, place * apart));
          return send(c.buyer, c.first.id, sent);
        }),
      );
      const answers = replies.map((reply) => (reply as PromiseFulfilledResult<Awaited<ReturnType<typeof send>>>).value);
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(new Set(answers.map((answer) => (answer.json() as IPurchaseOrder).reference)).size).toBe(1);
      expect(await c.listed()).toHaveLength(round);
      // No number lost to the sends that came second.
      expect(await c.counter()).toBe(round);
    }
  });

  it('issues one order when two prices meet under one key: the other is refused', async () => {
    const c = await aCompany();
    for (let round = 1; round <= ROUNDS; round += 1) {
      const sent = c.order();
      const priced = [10_000, 20_000].map((unitPrice) => ({ ...sent, lines: [{ ...sent.lines[0]!, unitPrice }] }));
      const replies = await atOnce(priced.map((data) => () => send(c.buyer, c.first.id, data)));
      const codes = replies.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0));
      expect([...codes].sort()).toEqual([201, 409]);
      const [latest] = await c.listed();
      expect(latest!.lines[0]!.unitPrice).toBe(priced[codes.indexOf(201)]!.lines[0]!.unitPrice);
      expect(await c.counter()).toBe(round);
    }
  });

  it('keeps the prices from an author without budget:read, sent again too; asks the right before the key', async () => {
    const c = await aCompany();
    const sent = c.order();
    expect((await send(c.orderer, c.first.id, sent)).statusCode).toBe(201);
    const again = await send(c.orderer, c.first.id, sent);
    expect(again.statusCode).toBe(200);
    expect(again.json()).not.toHaveProperty('total');
    expect((again.json() as IPurchaseOrder).lines[0]).not.toHaveProperty('unitPrice');
    expect((await send(c.reader, c.first.id, sent)).statusCode).toBe(403);
  });

  it('keeps each company’s keys to itself; without a key, each send is an order, as before', async () => {
    const [mine, theirs] = [await aCompany(), await aCompany()];
    const clientId = randomUUID();
    expect((await send(mine.buyer, mine.first.id, mine.order({ clientId }))).statusCode).toBe(201);
    expect((await send(theirs.buyer, theirs.first.id, theirs.order({ clientId }))).statusCode).toBe(201);
    const keyless = mine.order({ clientId: undefined });
    expect([(await send(mine.buyer, mine.first.id, keyless)).statusCode, (await send(mine.buyer, mine.first.id, keyless)).statusCode]).toEqual([201, 201]);
    expect(await mine.listed()).toHaveLength(3);
    expect(await theirs.listed()).toHaveLength(1);
    expect((await send(mine.buyer, mine.first.id, mine.order({ clientId: 'abc' }))).statusCode).toBe(400);
  });
});
