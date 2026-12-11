import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEMO_ORGANIZATION_ID,
  ExternalRole,
  Permission,
  SUBCONTRACT_AMOUNT_MAX,
  SUBCONTRACT_ERRORS,
  SUBCONTRACT_FIELDS_WITHOUT_BUDGET,
  SUBCONTRACT_LABEL_MAX,
  SUBCONTRACT_RETENTION_MAX_BP,
  UserRole,
  type ISubcontract,
  type ISubcontractCreated,
} from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { GetSubcontractsHandler, GetSubcontractsQuery, SUBCONTRACT_HANDLERS } from '../../src/app/subcontract/application/subcontract.handlers';
import { SUBCONTRACT_PORT } from '../../src/app/subcontract/domain/subcontract.port';
import { SubcontractRepository } from '../../src/app/subcontract/infrastructure/subcontract.repository';
import { SubcontractController } from '../../src/app/subcontract/presentation/subcontract.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { buildTenantPrismaClient } from '../../src/app/shared/prisma/tenant-prisma.client';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { atOnce, harness } from './harness';

const SECRET = 'test-only-secret-for-the-subcontracts-spec-4e82';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };
const fields = (body: unknown) => (body as Refusal).errors.map((error) => `${error.field}:${error.code}`);
/** Every key of docs/35 §4 that is money, or says something of it. */
const MONEY_KEYS = ['amount', 'retentionRateBp', 'certified', 'retention', 'paid', 'due', 'previousAmount', 'toCommit', 'overpaid'];
/** Every key, at any depth. */
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : [];

/**
 * The contracts of a worksite through HTTP (docs/35 §4 and §5): the real
 * guards and locator, the real repository through the tenant filter. Who
 * reads the money, the order of a creation sent again, and one answer for a
 * contract unknown, another company's or out of reach.
 */
describe('the subcontracts of a worksite, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const identity = () => new IdentityPrismaService(h.prisma, h.tenant);

  beforeAll(async () => {
    @Module({
      imports: [CqrsModule, ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }), JwtModule.register({})],
      controllers: [SubcontractController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: SUBCONTRACT_PORT, useValue: new SubcontractRepository(h.prisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(identity()) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(identity()) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...SUBCONTRACT_HANDLERS,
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

  /**
   * A company with two worksites. On the first: a buyer who sees money
   * (`purchase:order`, `budget:read`), a buyer who does not, a reader who
   * does not; one with `budget:read` on the second worksite only.
   */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const token = (id: string) => jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, grants: { permissions: Permission[]; worksiteIds: string[] }[]) => {
      const account = accounts[index]!;
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      for (const { permissions, worksiteIds } of grants) {
        const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
        await h.base.userAccess.create({
          data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) } },
        });
      }
      h.access.changed();
      return { id: account.id, token: await token(account.id) };
    };
    const buyer = await holding(1, [{ permissions: [Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.BUDGET_READ], worksiteIds: [first.id, second.id] }]);
    const orderer = await holding(2, [{ permissions: [Permission.PURCHASE_READ, Permission.PURCHASE_ORDER], worksiteIds: [first.id] }]);
    const reader = await holding(3, [{ permissions: [Permission.PURCHASE_READ], worksiteIds: [first.id] }]);
    const elsewhere = await holding(4, [
      { permissions: [Permission.PURCHASE_READ, Permission.PURCHASE_ORDER], worksiteIds: [first.id] },
      { permissions: [Permission.BUDGET_READ], worksiteIds: [second.id] },
    ]);
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Bordures du Sahel', taxId: '1234567ABC000', phone: '+21671000000', address: 'Sousse' } });
    const task = (worksiteId = first.id, parentId: string | null = null) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId, parentId, level: 'task', sortOrder: 1, label: `Bordures ${randomUUID().slice(0, 4)}` } });
    return { organizationId, accounts, first, second, buyer, orderer, reader, elsewhere, supplier, task, holding, token };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;

  const send = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const list = (token: string, worksiteId: string) => send(token, 'GET', `/worksites/${worksiteId}/subcontracts`);
  const create = (token: string, worksiteId: string, payload: object) => send(token, 'POST', `/worksites/${worksiteId}/subcontracts`, payload);
  const patch = (token: string, id: string, payload: object) => send(token, 'PATCH', `/subcontracts/${id}`, payload);
  const remove = (token: string, id: string) => send(token, 'DELETE', `/subcontracts/${id}`);
  const contract = async (c: Company, over: Record<string, unknown> = {}) => ({
    requestId: randomUUID(),
    supplierId: c.supplier.id,
    label: 'Bordures PK 2+000 – 4+500',
    amount: 80_000_000,
    retentionRateBp: 500,
    taskIds: [(await c.task()).id],
    ...over,
  });
  const created = async (c: Company, over: Record<string, unknown> = {}) => {
    const reply = await create(c.buyer.token, c.first.id, await contract(c, over));
    expect(reply.statusCode).toBe(201);
    return (reply.json() as ISubcontractCreated).id;
  };
  /** A statement as the API will write it (SC-2): straight into the table here. */
  const stated = (c: Company, subcontractId: string, percent: number, amount: number, byId: string | null = c.buyer.id) =>
    h.base.subcontractStatement.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, subcontractId, percent, amount: BigInt(amount), statedOn: new Date('2026-12-10T00:00:00Z'), byId, requestId: randomUUID() },
    });
  const paid = (c: Company, subcontractId: string | null, amount: number, cancelled = false) =>
    h.base.expense.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, type: 'subcontracting', subcontractId, amount: BigInt(amount), date: new Date('2026-12-05T00:00:00Z'), paidFrom: 'company', ...(cancelled ? { cancelledAt: new Date() } : {}) },
    });

  describe('reading and the money (docs/35 §4)', () => {
    it('takes a contract, read back with its money under budget:read: certified, retention, paid, due', async () => {
      const c = await aCompany();
      const line = await c.task();
      const id = await created(c, { taskIds: [line.id] });
      await stated(c, id, 40, 32_000_000);
      await paid(c, id, 10_000_000);
      await paid(c, id, 99_000_000, true);
      await paid(c, null, 5_000_000);
      const [read] = (await list(c.buyer.token, c.first.id)).json() as ISubcontract[];
      expect(read).toEqual({
        id,
        supplierId: c.supplier.id,
        supplierName: 'Bordures du Sahel',
        label: 'Bordures PK 2+000 – 4+500',
        taskIds: [line.id],
        lastStatement: { percent: 40, on: '2026-12-10', byLabel: expect.any(String) },
        version: 1,
        amount: 80_000_000,
        retentionRateBp: 500,
        certified: 32_000_000,
        retention: 1_600_000,
        paid: 10_000_000,
        due: 20_400_000,
      });
    });

    it('withholds every money key, built from the whitelist, without budget:read here — even with it on another worksite', async () => {
      const c = await aCompany();
      const id = await created(c);
      await stated(c, id, 10, 8_000_000);
      // Paid ahead: the sign of due is money too.
      await paid(c, id, 50_000_000);
      for (const token of [c.orderer.token, c.reader.token, c.elsewhere.token]) {
        const reply = await list(token, c.first.id);
        expect(reply.statusCode).toBe(200);
        const [read] = reply.json() as ISubcontract[];
        expect(Object.keys(read!).sort()).toEqual([...SUBCONTRACT_FIELDS_WITHOUT_BUDGET].sort());
        expect(keysOf(reply.json()).filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
        expect(read!.lastStatement).toEqual({ percent: 10, on: '2026-12-10', byLabel: expect.any(String) });
      }
    });

    it('never sends the supplier’s tax id, phone or address, nor an account id', async () => {
      const c = await aCompany();
      const id = await created(c);
      await stated(c, id, 10, 8_000_000);
      for (const token of [c.buyer.token, c.reader.token]) {
        const body = (await list(token, c.first.id)).body;
        for (const secret of ['1234567ABC000', '+21671000000', 'Sousse', c.buyer.id]) {
          expect(body).not.toContain(secret);
        }
      }
    });

    it('reads 30 contracts in as many queries as one', async () => {
      let queries = 0;
      const base = new PrismaClient();
      const counted = base.$extends({ query: { $allOperations({ args, query }) { queries += 1; return query(args); } } });
      const tenantCounted = buildTenantPrismaClient(counted as unknown as PrismaClient, h.tenant, { enabled: true });
      const handler = new GetSubcontractsHandler(new SubcontractRepository(tenantCounted), new PrismaAccountDirectory(new IdentityPrismaService(tenantCounted, h.tenant)));
      const c = await aCompany();
      const grant = await h.as(c.organizationId, () => h.access.grantFor(c.buyer.id));
      const seed = async (n: number) => {
        for (let i = 0; i < n; i += 1) {
          const id = await created(c);
          await stated(c, id, 10, 8_000_000);
          await paid(c, id, 1_000);
        }
      };
      const read = async () => {
        queries = 0;
        const items = await h.as(c.organizationId, () => handler.execute(new GetSubcontractsQuery({ id: c.buyer.id, grant }, c.first.id)));
        return { items, queries };
      };
      await seed(1);
      const one = await read();
      await seed(29);
      const thirty = await read();
      expect(thirty.items).toHaveLength(30);
      expect(thirty.queries).toBe(one.queries);
      await base.$disconnect();
    });
  });

  describe('a creation sent again: the right, then requestId, then the rules', () => {
    it('gives the same author’s contract back on this worksite (200), before any rule — one row', async () => {
      const c = await aCompany();
      const sent = await contract(c);
      const first = await create(c.buyer.token, c.first.id, sent);
      expect(first.statusCode).toBe(201);
      const again = await create(c.buyer.token, c.first.id, { ...sent, amount: 0, taskIds: [randomUUID()] });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ id: (first.json() as ISubcontractCreated).id, replayed: true });
      expect(await h.base.subcontract.count({ where: { requestId: sent.requestId } })).toBe(1);
    });

    it('refuses the key used by another author, or on another worksite — 409 with no id', async () => {
      const c = await aCompany();
      const sent = await contract(c);
      const { id } = (await create(c.buyer.token, c.first.id, sent)).json() as ISubcontractCreated;
      const taken = [await create(c.orderer.token, c.first.id, sent), await create(c.buyer.token, c.second.id, { ...sent, taskIds: [(await c.task(c.second.id)).id] })];
      for (const reply of taken) {
        expect(reply.statusCode).toBe(409);
        expect(fields(reply.json())).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
        expect(reply.body).not.toContain(id);
      }
    });

    it('answers a sending again without the right as the first sending: 403, the key not even read', async () => {
      const c = await aCompany();
      const sent = await contract(c);
      await create(c.buyer.token, c.first.id, sent);
      const fresh = await create(c.reader.token, c.first.id, await contract(c));
      const again = await create(c.reader.token, c.first.id, sent);
      expect([fresh.statusCode, again.statusCode]).toEqual([403, 403]);
      expect(again.json()).toEqual(fresh.json());
    });

    it('keeps one contract when the same is sent twice at once', async () => {
      const c = await aCompany();
      const sent = await contract(c);
      const replies = await atOnce([() => create(c.buyer.token, c.first.id, sent), () => create(c.buyer.token, c.first.id, sent)]);
      const codes = replies.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0)).sort();
      expect(codes).toEqual([200, 201]);
      expect(await h.base.subcontract.count({ where: { requestId: sent.requestId } })).toBe(1);
    });
  });

  describe('the rules of a contract', () => {
    it('refuses an amount, a rate or lines out of bounds, all said at once', async () => {
      const c = await aCompany();
      for (const amount of [0, SUBCONTRACT_AMOUNT_MAX + 1]) {
        expect(fields((await create(c.buyer.token, c.first.id, await contract(c, { amount }))).json())).toEqual([`amount:${SUBCONTRACT_ERRORS.amountRange}`]);
      }
      const line = (await c.task()).id;
      const reply = await create(c.buyer.token, c.first.id, await contract(c, { amount: -1, retentionRateBp: SUBCONTRACT_RETENTION_MAX_BP + 1, taskIds: [line, line] }));
      expect(fields(reply.json()).sort()).toEqual([`amount:${SUBCONTRACT_ERRORS.amountRange}`, `retentionRateBp:${SUBCONTRACT_ERRORS.invalid}`, `taskIds:${SUBCONTRACT_ERRORS.invalid}`].sort());
      expect(fields((await create(c.buyer.token, c.first.id, await contract(c, { taskIds: [] }))).json())).toEqual([`taskIds:${SUBCONTRACT_ERRORS.invalid}`]);
      for (const label of ['   ', 'x'.repeat(SUBCONTRACT_LABEL_MAX + 1), 'Bordures\u202E']) {
        expect((await create(c.buyer.token, c.first.id, await contract(c, { label }))).statusCode).toBe(400);
      }
      // The bounds are those of the database: the largest amount taken.
      expect((await create(c.buyer.token, c.first.id, await contract(c, { amount: SUBCONTRACT_AMOUNT_MAX, retentionRateBp: SUBCONTRACT_RETENTION_MAX_BP }))).statusCode).toBe(201);
      expect(await h.base.subcontract.count({ where: { organizationId: c.organizationId } })).toBe(1);
    });

    it('refuses a supplier deleted or another company’s, a line of another worksite, a line with lines below, a completed worksite', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const gone = await h.base.supplier.create({ data: { organizationId: c.organizationId, name: 'Fermé', deletedAt: new Date() } });
      for (const supplierId of [gone.id, b.supplier.id, randomUUID()]) {
        const reply = await create(c.buyer.token, c.first.id, await contract(c, { supplierId }));
        expect(reply.statusCode).toBe(404);
        expect(fields(reply.json())).toEqual([`supplierId:${SUBCONTRACT_ERRORS.supplierUnknown}`]);
      }
      for (const taskId of [(await c.task(c.second.id)).id, (await b.task()).id, randomUUID()]) {
        expect((await create(c.buyer.token, c.first.id, await contract(c, { taskIds: [taskId] }))).statusCode).toBe(404);
      }
      const parent = await c.task();
      await c.task(c.first.id, parent.id);
      const notLeaf = await create(c.buyer.token, c.first.id, await contract(c, { taskIds: [parent.id] }));
      expect(notLeaf.statusCode).toBe(409);
      expect(fields(notLeaf.json())).toEqual([`taskIds:${SUBCONTRACT_ERRORS.taskNotLeaf}`]);
      await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
      const closed = await create(c.buyer.token, c.first.id, await contract(c));
      expect(closed.statusCode).toBe(409);
      expect(fields(closed.json())).toEqual([`worksiteId:${SUBCONTRACT_ERRORS.worksiteCompleted}`]);
      expect(await h.base.subcontract.count({ where: { organizationId: c.organizationId } })).toBe(0);
    });
  });

  describe('one answer for a contract unknown, another company’s or out of reach (A/B, X/Y)', () => {
    it('answers 404 on every route, the same, the body naming only the id asked', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const theirs = await created(b);
      // X/Y: the orderer reaches the first worksite only; this one is of the second.
      const ours = (await create(c.buyer.token, c.second.id, await contract(c, { taskIds: [(await c.task(c.second.id)).id] }))).json() as ISubcontractCreated;
      for (const id of [randomUUID(), theirs, ours.id]) {
        for (const reply of [
          await patch(c.orderer.token, id, { version: 1, label: 'x' }),
          await remove(c.orderer.token, id),
        ]) {
          expect(reply.statusCode).toBe(404);
          expect(reply.json()).toMatchObject({ message: `Subcontract with id ${id} not found` });
        }
      }
      // B's contract untouched.
      expect(await h.base.subcontract.count({ where: { id: theirs } })).toBe(1);
    });

    it('answers 404 for a contract of a deleted worksite, as unknown', async () => {
      const c = await aCompany();
      const id = await created(c);
      await h.base.worksite.update({ where: { id: c.first.id }, data: { deletedAt: new Date() } });
      for (const reply of [await patch(c.buyer.token, id, { version: 1, label: 'x' }), await remove(c.buyer.token, id)]) {
        expect(reply.statusCode).toBe(404);
        expect(reply.json()).toMatchObject({ message: `Subcontract with id ${id} not found` });
      }
      expect(await h.base.subcontract.findUniqueOrThrow({ where: { id } })).toMatchObject({ label: 'Bordures PK 2+000 – 4+500', version: 1 });
    });

    it('finds a contract’s worksite only while it lives, and only in the caller’s company — at the locator itself', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const id = await created(c);
      const locator = new PrismaWorksiteLocator(h.prisma);
      expect(await h.as(c.organizationId, () => locator.worksiteOf('subcontract', id))).toBe(c.first.id);
      expect(await h.as(b.organizationId, () => locator.worksiteOf('subcontract', id))).toBeNull();
      await h.base.worksite.update({ where: { id: c.first.id }, data: { deletedAt: new Date() } });
      expect(await h.as(c.organizationId, () => locator.worksiteOf('subcontract', id))).toBeNull();
    });

    it('refuses a PATCH with lines of another worksite or company as unknown lines', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const id = await created(c);
      for (const taskId of [(await c.task(c.second.id)).id, (await b.task()).id]) {
        expect((await patch(c.buyer.token, id, { version: 1, taskIds: [taskId] })).statusCode).toBe(404);
      }
      expect(await h.base.subcontractTask.count({ where: { subcontractId: id } })).toBe(1);
    });

    it('refuses an outside party on every route, whatever its profile holds', async () => {
      const c = await aCompany();
      const id = await created(c);
      const outside = await h.as(c.organizationId, () =>
        h.users.save(
          User.create({ id: randomUUID(), organizationId: c.organizationId, email: `${randomUUID().slice(0, 8)}@moe.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole: ExternalRole.ENGINEER }),
        ),
      );
      const profile = await h.base.accessProfile.create({
        data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.BUDGET_READ] },
      });
      await h.base.userAccess.deleteMany({ where: { userId: outside.id } });
      await h.base.userAccess.create({ data: { organizationId: c.organizationId, userId: outside.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } } });
      h.access.changed();
      const token = await c.token(outside.id);
      for (const reply of [
        await list(token, c.first.id),
        await create(token, c.first.id, await contract(c)),
        await patch(token, id, { version: 1, label: 'x' }),
        await remove(token, id),
      ]) {
        expect([403, 404]).toContain(reply.statusCode);
        expect(reply.body).not.toContain('Bordures');
      }
      expect(await h.base.subcontract.count({ where: { organizationId: c.organizationId } })).toBe(1);
    });
  });

  describe('changing a contract', () => {
    it('amends with a reason, kept and read back under budget:read; label and lines too', async () => {
      const c = await aCompany();
      const id = await created(c);
      const other = (await c.task()).id;
      expect((await patch(c.buyer.token, id, { version: 1, amount: 90_000_000, amendmentReason: '  Tronçon prolongé  ', label: 'Bordures PK 2+000 – 5+000', taskIds: [other] })).statusCode).toBe(204);
      const [read] = (await list(c.buyer.token, c.first.id)).json() as ISubcontract[];
      expect(read).toMatchObject({ amount: 90_000_000, label: 'Bordures PK 2+000 – 5+000', taskIds: [other], version: 2 });
      // Kept, read by the amendments' route (next PR): before, after, why, who.
      expect(await h.base.subcontractAmendment.findMany({ where: { subcontractId: id }, select: { previousAmount: true, amount: true, reason: true, byId: true } })).toEqual([
        { previousAmount: 80_000_000n, amount: 90_000_000n, reason: 'Tronçon prolongé', byId: c.buyer.id },
      ]);
      // The same amount again: nothing amended.
      expect((await patch(c.buyer.token, id, { version: 2, amount: 90_000_000, amendmentReason: 'Rien' })).statusCode).toBe(204);
      expect(await h.base.subcontractAmendment.count({ where: { subcontractId: id } })).toBe(1);
    });

    it('refuses an amount without budget:read before comparing it — 403, never amountBelowCertified', async () => {
      const c = await aCompany();
      const id = await created(c);
      await stated(c, id, 50, 40_000_000);
      for (const token of [c.orderer.token, c.elsewhere.token]) {
        for (const amount of [1, 39_999_999, 40_000_000, 90_000_000]) {
          expect((await patch(token, id, { version: 1, amount, amendmentReason: 'Essai' })).statusCode).toBe(403);
        }
      }
      // With it: the comparison, said.
      const below = await patch(c.buyer.token, id, { version: 1, amount: 39_999_999, amendmentReason: 'Réduit' });
      expect(below.statusCode).toBe(409);
      expect(fields(below.json())).toEqual([`amount:${SUBCONTRACT_ERRORS.amountBelowCertified}`]);
      expect((await patch(c.buyer.token, id, { version: 1, amount: 40_000_000, amendmentReason: 'Réduit au constaté' })).statusCode).toBe(204);
      // Without budget:read, the label and the lines still change.
      expect((await patch(c.orderer.token, id, { version: 2, label: 'Bordures RN7' })).statusCode).toBe(204);
    });

    it('refuses a stale version, null, a missing reason, a reason without an amount', async () => {
      const c = await aCompany();
      const id = await created(c);
      const stale = await patch(c.buyer.token, id, { version: 2, label: 'x' });
      expect(stale.statusCode).toBe(409);
      expect(fields(stale.json())).toEqual([`version:${SUBCONTRACT_ERRORS.stale}`]);
      for (const nulled of [{ amount: null }, { taskIds: null }, { label: null }]) {
        expect((await patch(c.buyer.token, id, { version: 1, ...nulled })).statusCode).toBe(400);
      }
      for (const amendmentReason of [undefined, '', '   ']) {
        expect(fields((await patch(c.buyer.token, id, { version: 1, amount: 90_000_000, amendmentReason })).json())).toEqual([`amendmentReason:${SUBCONTRACT_ERRORS.amendmentNeedsReason}`]);
      }
      expect(fields((await patch(c.buyer.token, id, { version: 1, amendmentReason: 'Seul' })).json())).toEqual([`amendmentReason:${SUBCONTRACT_ERRORS.invalid}`]);
      expect(await h.base.subcontract.findUniqueOrThrow({ where: { id } })).toMatchObject({ version: 1, amount: 80_000_000n });
    });
  });

  describe('deleting a contract', () => {
    it('deletes one with nothing on it; refuses one with a statement, an amendment, a payment even cancelled', async () => {
      const c = await aCompany();
      const empty = await created(c);
      expect((await remove(c.orderer.token, empty)).statusCode).toBe(204);
      expect((await list(c.buyer.token, c.first.id)).json()).toEqual([]);
      const holders = [
        async (id: string) => void (await stated(c, id, 10, 8_000_000)),
        async (id: string) => void (await patch(c.buyer.token, id, { version: 1, amount: 90_000_000, amendmentReason: 'Prolongé' })),
        async (id: string) => void (await paid(c, id, 1_000, true)),
      ];
      for (const hold of holders) {
        const id = await created(c);
        await hold(id);
        const refused = await remove(c.buyer.token, id);
        expect(refused.statusCode).toBe(409);
        expect(fields(refused.json())).toEqual([`id:${SUBCONTRACT_ERRORS.subcontractInUse}`]);
        expect(await h.base.subcontract.count({ where: { id } })).toBe(1);
      }
    });
  });

  describe('the database', () => {
    it('keeps statements and amendments frozen; an author erased leaves them, read back unnamed', async () => {
      const c = await aCompany();
      const id = await created(c);
      const statement = await stated(c, id, 10, 8_000_000, c.accounts[2]!.id);
      await h.base.subcontractAmendment.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, subcontractId: id, previousAmount: 80_000_000n, amount: 90_000_000n, reason: 'Prolongé', byId: c.accounts[2]!.id } });
      await expect(h.base.subcontractStatement.update({ where: { id: statement.id }, data: { percent: 20 } })).rejects.toThrow(/never changed/);
      await expect(h.base.subcontractStatement.delete({ where: { id: statement.id } })).rejects.toThrow(/never deleted/);
      await expect(h.base.subcontractAmendment.updateMany({ where: { subcontractId: id }, data: { amount: 1n } })).rejects.toThrow(/never changed/);
      await expect(h.base.subcontractAmendment.deleteMany({ where: { subcontractId: id } })).rejects.toThrow(/never deleted/);
      // The negative control: the author set to null with anything else changed is refused.
      await expect(h.base.subcontractStatement.update({ where: { id: statement.id }, data: { byId: null, percent: 20 } })).rejects.toThrow(/never changed/);
      await expect(h.base.subcontractAmendment.updateMany({ where: { subcontractId: id }, data: { byId: null, amount: 1n } })).rejects.toThrow(/never changed/);
      await h.base.userAccess.deleteMany({ where: { userId: c.accounts[2]!.id } });
      await h.base.user.delete({ where: { id: c.accounts[2]!.id } });
      const [read] = (await list(c.buyer.token, c.first.id)).json() as ISubcontract[];
      expect(read!.lastStatement).toEqual({ percent: 10, on: '2026-12-10', byLabel: null });
      expect(await h.base.subcontractAmendment.findMany({ where: { subcontractId: id }, select: { amount: true, byId: true } })).toEqual([{ amount: 90_000_000n, byId: null }]);
    });

    it('bounds as shared does, and keeps a contract, a statement, an amendment and a payment on one worksite', async () => {
      const c = await aCompany();
      const id = await created(c);
      const row = (over: object) =>
        h.base.subcontract.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, supplierId: c.supplier.id, label: 'x', amount: 1n, requestId: randomUUID(), ...over } });
      await expect(row({ amount: BigInt(SUBCONTRACT_AMOUNT_MAX + 1) })).rejects.toThrow(/ck_subcontracts_amount/);
      await expect(row({ amount: 0n })).rejects.toThrow(/ck_subcontracts_amount/);
      await expect(row({ retentionRateBp: SUBCONTRACT_RETENTION_MAX_BP + 1 })).rejects.toThrow(/ck_subcontracts_retention/);
      await expect(row({ label: 'x'.repeat(SUBCONTRACT_LABEL_MAX + 1) })).rejects.toThrow(/ck_subcontracts_label/);
      await expect(row({ label: '  ' })).rejects.toThrow(/ck_subcontracts_label/);
      await row({ amount: BigInt(SUBCONTRACT_AMOUNT_MAX), retentionRateBp: SUBCONTRACT_RETENTION_MAX_BP, label: 'x'.repeat(SUBCONTRACT_LABEL_MAX) });
      await expect(row({ worksiteId: (await aCompany()).first.id })).rejects.toThrow(/fk_subcontracts_worksites/);
      await expect(
        h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, type: 'subcontracting', subcontractId: id, amount: 1n, date: new Date(), paidFrom: 'company' } }),
      ).rejects.toThrow(/fk_expenses_subcontracts/);
      await expect(
        h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, type: 'materials', subcontractId: id, amount: 1n, date: new Date(), paidFrom: 'company' } }),
      ).rejects.toThrow(/ck_expenses_subcontract_type/);
      await expect(
        h.base.subcontractStatement.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, subcontractId: id, percent: 1, amount: 1n, statedOn: new Date(), requestId: randomUUID() } }),
      ).rejects.toThrow(/fk_subcontract_statements_subcontracts/);
      await expect(stated(c, id, 101, 1)).rejects.toThrow(/ck_subcontract_statements_percent/);
    });

    it('keeps a line a contract covers: the planning says taskHasRecords', async () => {
      const c = await aCompany();
      const line = await c.task();
      await created(c, { taskIds: [line.id] });
      const outcome = await h.as(c.organizationId, () => new WorksitePlanRepository(h.prisma).deleteLine(line.id));
      expect(outcome.kind).toBe('records');
      expect(await h.base.worksiteTask.count({ where: { id: line.id } })).toBe(1);
    });

    it('lets the demonstration’s purge take contracts, statements, amendments and their payments', async () => {
      await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
      const worksite = await h.base.worksite.create({
        data: { organizationId: DEMO_ORGANIZATION_ID, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Démo', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
      });
      const supplier = await h.base.supplier.create({ data: { organizationId: DEMO_ORGANIZATION_ID, name: 'Démo' } });
      const task = await h.base.worksiteTask.create({ data: { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, level: 'task', sortOrder: 1, label: 'Démo' } });
      const demo = await h.base.subcontract.create({
        data: { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, supplierId: supplier.id, label: 'Démo', amount: 1_000n, requestId: randomUUID(), tasks: { create: [{ taskId: task.id }] } },
      });
      const on = { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, subcontractId: demo.id };
      await h.base.subcontractStatement.create({ data: { ...on, percent: 10, amount: 100n, statedOn: new Date(), requestId: randomUUID() } });
      await h.base.subcontractAmendment.create({ data: { ...on, previousAmount: 900n, amount: 1_000n, reason: 'Démo' } });
      await h.base.expense.create({ data: { ...on, type: 'subcontracting', amount: 100n, date: new Date(), paidFrom: 'company' } });
      await reset(h.base);
      for (const count of [
        h.base.subcontract.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
        h.base.subcontractStatement.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
        h.base.subcontractAmendment.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
        h.base.worksite.count({ where: { organizationId: DEMO_ORGANIZATION_ID } }),
      ]) {
        expect(await count).toBe(0);
      }
    });
  });
});
