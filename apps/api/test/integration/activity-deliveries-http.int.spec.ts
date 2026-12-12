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
import { IActivityPage, ICreateDelivery, IDelivery, Permission, purchaseOrderReference, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { FILE_STORE } from '../../src/app/files/domain/file.ports';
import { RecordDeliveryHandler } from '../../src/app/purchase/application/delivery.handlers';
import { DELIVERY_PORT } from '../../src/app/purchase/domain/delivery.port';
import { PURCHASE_ORDER_PORT } from '../../src/app/purchase/domain/purchase-order.port';
import { DeliveryRepository } from '../../src/app/purchase/infrastructure/delivery.repository';
import { PurchaseOrderRepository } from '../../src/app/purchase/infrastructure/purchase-order.repository';
import { DeliveryController } from '../../src/app/purchase/presentation/delivery.controller';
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
import { atOnce, harness, ROUNDS, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-activity-deliveries-spec-8e41';
const ISSUER = 'chantia-identity';

/** A delivery received tells the feed, in its own transaction, one line per material (docs/26 §2): how much of what, against which order — never a price. */
describe('deliveries in the activity feed, through HTTP', () => {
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
      controllers: [DeliveryController, ActivityController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: PURCHASE_ORDER_PORT, useValue: new PurchaseOrderRepository(h.prisma) },
        { provide: DELIVERY_PORT, useValue: new DeliveryRepository(h.prisma) },
        { provide: FILE_STORE, useValue: { findForWorksite: async () => null } },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(feedPrisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(feedPrisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        RecordDeliveryHandler,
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

  /** A worksite with an open order of two lines — one of the catalog, one of the company's own materials — and a looker and a buyer. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }]);
    const worksite = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Carrière Ben Arous' } });
    const catalog = await h.base.catalogMaterial.findFirstOrThrow({ orderBy: { sortOrder: 'asc' }, include: { translations: true } });
    const category = await h.base.materialCategory.findFirstOrThrow();
    const own = await h.base.material.create({ data: { organizationId, categoryId: category.id, label: 'Grave locale', unit: catalog.unit } });
    const number = Math.floor(Math.random() * 1_000_000);
    const order = await h.base.purchaseOrder.create({
      data: {
        organizationId,
        worksiteId: worksite.id,
        supplierId: supplier.id,
        year: 2026,
        number,
        orderedOn: new Date('2026-11-20T00:00:00Z'),
        createdById: accounts[0]!.id,
        lines: {
          create: [
            { organizationId, position: 1, catalogMaterialId: catalog.id, unit: catalog.unit, quantity: 200, unitPrice: 45_000n, lineTotal: 9_000_000n },
            { organizationId, position: 2, materialId: own.id, unit: catalog.unit, quantity: 50, unitPrice: 31_000n, lineTotal: 1_550_000n },
          ],
        },
      },
      include: { lines: { orderBy: { position: 'asc' } } },
    });
    const token = (id: string, role: UserRole) => jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return { id: account.id, token: await token(account.id, UserRole.FOREMAN) };
    };
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    // The whole team sees the feed (docs/26 §1); only purchase:read opens the delivery.
    const looker = await holding(1, [Permission.WORKSITE_READ]);
    const buyer = await holding(2, [Permission.WORKSITE_READ, Permission.PURCHASE_READ]);
    const french = catalog.translations.find((one) => one.locale === 'fr')!.label;
    return { organizationId, worksite, order, reference: purchaseOrderReference(2026, number), catalog, french, admin, looker, buyer };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;
  const body = (c: Company, over: Partial<ICreateDelivery> = {}): ICreateDelivery => ({
    deliveredOn: '2026-12-05',
    noteNumber: 'BL 4512',
    notes: 'Camion bâché',
    lines: [
      { orderLineId: c.order.lines[0]!.id, quantity: 30 },
      { orderLineId: c.order.lines[1]!.id, quantity: 12.5 },
    ],
    clientId: randomUUID(),
    ...over,
  });
  const receive = (c: Company, payload: ICreateDelivery) => call(c.admin.token, 'POST', `/purchase-orders/${c.order.id}/deliveries`, payload);
  const deliveriesIn = async (c: Company, token = c.admin.token) =>
    ((await call(token, 'GET', `/worksites/${c.worksite.id}/activity?limit=50`)).json() as IActivityPage).items.filter((item) => item.kind === 'delivery.received');

  it('tells each material received: how much, against which order, by whom — never a price, a note or a supplier', async () => {
    const c = await aCompany();
    const reply = await receive(c, body(c));
    expect(reply.statusCode).toBe(201);
    const delivery = reply.json() as IDelivery;
    for (const viewer of [c.looker, c.buyer]) {
      const items = await deliveriesIn(c, viewer.token);
      const opened = viewer === c.buyer ? delivery.id : null;
      expect(items).toHaveLength(2);
      expect(items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ subjectLabel: c.french, subjectId: opened, task: null, params: { quantity: 30, unit: c.catalog.unit, order: c.reference }, actor: expect.objectContaining({ id: c.admin.id }) }),
          expect.objectContaining({ subjectLabel: 'Grave locale', subjectId: opened, task: null, params: { quantity: 12.5, unit: c.catalog.unit, order: c.reference } }),
        ]),
      );
      expect(saidIn(items)).not.toMatch(/45000|31000|Ben Arous|BL 4512|bâché|price|amount/i);
    }
  });

  it('writes its lines once for a delivery sent again under its key — even twice at once — and none for a refused one', async () => {
    const c = await aCompany();
    const once = body(c);
    expect((await receive(c, once)).statusCode).toBe(201);
    expect((await receive(c, once)).statusCode).toBe(200);
    for (let round = 0; round < ROUNDS; round += 1) {
      const twice = body(c);
      const replies = await atOnce([() => receive(c, twice), () => receive(c, twice)]);
      expect(replies.map(status).sort()).toEqual([200, 201]);
    }
    // Another content under a key taken: refused, nothing told.
    expect((await receive(c, { ...once, noteNumber: 'BL 9999' })).statusCode).toBe(409);
    await h.base.purchaseOrder.update({ where: { id: c.order.id }, data: { status: 'cancelled' } });
    expect((await receive(c, body(c))).statusCode).toBe(409);
    expect(await deliveriesIn(c)).toHaveLength(2 * (1 + ROUNDS));
  });

  it('keeps the order’s order: newest first in the feed, all within a second of the first read, in the order’s order once sorted by time', async () => {
    for (const size of [3, 45]) {
      const c = await aCompany();
      const materials = await Promise.all(
        Array.from({ length: size }, (_, i) => h.base.material.create({ data: { organizationId: c.organizationId, categoryId: c.catalog.categoryId, label: `Matériau ${String(i + 1).padStart(2, '0')}`, unit: c.catalog.unit } })),
      );
      // Positions written out of the lines' creation order: the order's position decides, nothing else.
      const big = await h.base.purchaseOrder.create({
        data: {
          organizationId: c.organizationId,
          worksiteId: c.worksite.id,
          supplierId: c.order.supplierId,
          year: 2026,
          number: Math.floor(Math.random() * 1_000_000),
          orderedOn: new Date('2026-11-20T00:00:00Z'),
          createdById: c.admin.id,
          lines: { create: materials.map((material, i) => ({ organizationId: c.organizationId, position: size - i, materialId: material.id, unit: c.catalog.unit, quantity: 10, unitPrice: 1_000n, lineTotal: 10_000n })).reverse() },
        },
        include: { lines: { orderBy: { position: 'asc' } } },
      });
      const reply = await call(c.admin.token, 'POST', `/purchase-orders/${big.id}/deliveries`, { deliveredOn: '2026-12-05', lines: big.lines.map((line) => ({ orderLineId: line.id, quantity: 1 })) });
      expect(reply.statusCode).toBe(201);
      const items = await deliveriesIn(c);
      const byPosition = [...big.lines].map((line) => materials.find((material) => material.id === line.materialId)!.label);
      // Newest first: the order's last line on top.
      expect(items.map((item) => item.subjectLabel)).toEqual([...byPosition].reverse());
      const first = Date.parse(items[0]!.occurredAt);
      expect(items.every((item) => first - Date.parse(item.occurredAt) < 1000)).toBe(true);
      const sorted = [...items].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
      expect(sorted.map((item) => item.subjectLabel)).toEqual(byPosition);
    }
  });

  it('reads twenty deliveries’ lines (forty in the feed), and their authors’ names, at the cost of one', async () => {
    const cost = async (count: number) => {
      const c = await aCompany();
      for (let i = 0; i < count; i += 1) {
        await receive(c, body(c));
      }
      reads = 0;
      const items = await deliveriesIn(c, c.looker.token);
      expect(items.filter((item) => item.actor !== null)).toHaveLength(2 * count);
      return reads;
    };
    expect(await cost(20)).toBe(await cost(1));
  });
});
