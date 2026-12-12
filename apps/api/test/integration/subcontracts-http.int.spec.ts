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
  ExpensePaidFrom,
  ExpenseType,
  type IExpense,
  ExternalRole,
  Permission,
  SUBCONTRACT_AMOUNT_MAX,
  SUBCONTRACT_ERRORS,
  SUBCONTRACT_REASON_MAX,
  SUBCONTRACT_FIELDS_WITHOUT_BUDGET,
  SUBCONTRACT_LABEL_MAX,
  SUBCONTRACT_RETENTION_MAX_BP,
  UserRole,
  type ISubcontract,
  type ISubcontractAmendment,
  type ISubcontractCreated,
  type ISubcontractStatement,
  siteToday,
} from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { RecordExpenseHandler } from '../../src/app/expense/application/expense.handlers';
import { NewExpense } from '../../src/app/expense/domain/expense';
import { EXPENSE_PORT } from '../../src/app/expense/domain/expense.port';
import { ExpenseRepository } from '../../src/app/expense/infrastructure/expense.repository';
import { ExpenseController } from '../../src/app/expense/presentation/expense.controller';
import { FILE_STORE } from '../../src/app/files/domain/file.ports';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ResourceNotFoundException } from '../../src/app/shared/domain/exceptions/not-found.exception';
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
import { atOnce, harness, ROUNDS } from './harness';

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
      controllers: [SubcontractController, ExpenseController],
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
        { provide: EXPENSE_PORT, useValue: new ExpenseRepository(h.prisma) },
        { provide: FILE_STORE, useValue: { findForWorksite: async () => null, signedLink: async () => null } },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(identity()) },
        RecordExpenseHandler,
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
  const amendments = (token: string, id: string) => send(token, 'GET', `/subcontracts/${id}/amendments`);
  const state = (token: string, id: string, payload: object) => send(token, 'POST', `/subcontracts/${id}/statements`, payload);
  const statementsOf = (token: string, id: string) => send(token, 'GET', `/subcontracts/${id}/statements`);
  const today = () => siteToday(new Date());
  const statement = (over: Record<string, unknown> = {}) => ({ requestId: randomUUID(), basedOn: null, percent: 40, on: today(), ...over });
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
      // The amendments are all money: refused, never emptied.
      for (const token of [c.orderer.token, c.reader.token, c.elsewhere.token]) {
        expect((await amendments(token, id)).statusCode).toBe(403);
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
      const { id } = first.json() as ISubcontractCreated;
      // Refused today, its supplier gone: the contract kept is given back all the same.
      await h.base.supplier.update({ where: { id: c.supplier.id }, data: { deletedAt: new Date() } });
      const again = await create(c.buyer.token, c.first.id, sent);
      expect([again.statusCode, again.json()]).toEqual([200, { id, replayed: true }]);
      // Amended and renamed since: still the one that request made.
      expect((await patch(c.buyer.token, id, { version: 1, amount: 90_000_000, amendmentReason: 'Prolongé', label: 'Bordures et caniveaux' })).statusCode).toBe(204);
      const later = await create(c.buyer.token, c.first.id, sent);
      expect([later.statusCode, later.json()]).toEqual([200, { id, replayed: true }]);
      expect(await h.base.subcontract.count({ where: { requestId: sent.requestId } })).toBe(1);
    });

    it('refuses the key sent again with another amount — 409 with no id, the contract as first kept', async () => {
      const c = await aCompany();
      const sent = await contract(c, { amount: 45_000_000 });
      const { id } = (await create(c.buyer.token, c.first.id, sent)).json() as ISubcontractCreated;
      // Its content is looked at before the rules: 0 is no amount, and says the same.
      for (const amount of [54_000_000, 0]) {
        const corrected = await create(c.buyer.token, c.first.id, { ...sent, amount });
        expect(corrected.statusCode).toBe(409);
        expect(fields(corrected.json())).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
        expect(corrected.body).not.toContain(id);
      }
      expect((await list(c.buyer.token, c.first.id)).json()).toEqual([expect.objectContaining({ id, amount: 45_000_000, version: 1 })]);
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

    it('keeps one contract when two amounts are sent at once under one key: the other is refused', async () => {
      const c = await aCompany();
      for (let round = 0; round < ROUNDS; round += 1) {
        const sent = await contract(c);
        const amounts = [45_000_000, 54_000_000];
        const replies = await atOnce(amounts.map((amount) => () => create(c.buyer.token, c.first.id, { ...sent, amount })));
        const codes = replies.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0));
        expect([...codes].sort()).toEqual([201, 409]);
        expect(await h.base.subcontract.findMany({ where: { requestId: sent.requestId }, select: { amount: true } })).toEqual([{ amount: BigInt(amounts[codes.indexOf(201)]!) }]);
      }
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
          await amendments(c.orderer.token, id),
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
      for (const reply of [await patch(c.buyer.token, id, { version: 1, label: 'x' }), await remove(c.buyer.token, id), await amendments(c.buyer.token, id)]) {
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
        await amendments(token, id),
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
      const [amendment] = (await amendments(c.buyer.token, id)).json() as ISubcontractAmendment[];
      expect(amendment).toEqual({ id: expect.any(String), previousAmount: 80_000_000, amount: 90_000_000, reason: 'Tronçon prolongé', at: expect.any(String), byLabel: expect.any(String) });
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

    it('takes a reason as plain text, over lines: a control or a text-direction character is a 400, nothing written', async () => {
      const c = await aCompany();
      const id = await created(c);
      const amend = (amendmentReason: string) => patch(c.buyer.token, id, { version: 1, amount: 90_000_000, amendmentReason });
      for (const hidden of ['\u0000', '\u0007', '\u202E', '\u2066', '\u200F', '\u2028']) {
        const refused = await amend(`Prolon${hidden}gé`);
        expect(refused.statusCode, JSON.stringify(hidden)).toBe(400);
        expect(refused.body).toContain('amendmentReason');
      }
      expect(fields((await amend('x'.repeat(SUBCONTRACT_REASON_MAX + 1))).json())).toEqual([`amendmentReason:${SUBCONTRACT_ERRORS.invalid}`]);
      expect(await h.base.subcontractAmendment.count({ where: { subcontractId: id } })).toBe(0);
      expect((await amend('Tronçon prolongé\nPK 4+500 à 5+000')).statusCode).toBe(204);
      expect(await h.base.subcontractAmendment.findMany({ where: { subcontractId: id }, select: { reason: true } })).toEqual([{ reason: 'Tronçon prolongé\nPK 4+500 à 5+000' }]);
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

  describe('statements (docs/35 §3.3)', () => {
    it('states, its amount worked out once and kept: an amendment later never rewrites it; read newest first', async () => {
      const c = await aCompany();
      const id = await created(c);
      const first = await state(c.orderer.token, id, statement({ percent: 40 }));
      expect(first.statusCode).toBe(201);
      // Written without budget:read: the answer says nothing of the money.
      expect(Object.keys(first.json()).sort()).toEqual(['id', 'replayed']);
      const firstId = (first.json() as ISubcontractCreated).id;
      expect((await patch(c.buyer.token, id, { version: 1, amount: 100_000_000, amendmentReason: 'Prolongé' })).statusCode).toBe(204);
      const second = await state(c.buyer.token, id, statement({ basedOn: firstId, percent: 50, reason: '  Tronçon 2 posé  ' }));
      expect(second.statusCode).toBe(201);
      const read = (await statementsOf(c.buyer.token, id)).json() as ISubcontractStatement[];
      expect(read).toEqual([
        { id: (second.json() as ISubcontractCreated).id, percent: 50, on: today(), reason: 'Tronçon 2 posé', byLabel: expect.any(String), amount: 50_000_000 },
        { id: firstId, percent: 40, on: today(), reason: null, byLabel: expect.any(String), amount: 32_000_000 },
      ]);
      const [contract] = (await list(c.buyer.token, c.first.id)).json() as ISubcontract[];
      expect(contract).toMatchObject({ certified: 50_000_000, lastStatement: { percent: 50 } });
      // Without budget:read, here or elsewhere: the percent, never the amount.
      for (const token of [c.reader.token, c.elsewhere.token]) {
        const plain = await statementsOf(token, id);
        expect(plain.statusCode).toBe(200);
        expect(keysOf(plain.json()).filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
        expect((plain.json() as ISubcontractStatement[]).map((one) => one.percent)).toEqual([50, 40]);
      }
    });

    it('refuses a statement overtaken, a percent out of range or lower without a reason, a day ahead', async () => {
      const c = await aCompany();
      const id = await created(c);
      const first = (await state(c.buyer.token, id, statement({ percent: 60 }))).json() as ISubcontractCreated;
      const overtaken = await state(c.buyer.token, id, statement({ basedOn: null, percent: 70 }));
      expect(overtaken.statusCode).toBe(409);
      expect(fields(overtaken.json())).toEqual([`basedOn:${SUBCONTRACT_ERRORS.statementChanged}`]);
      expect(fields((await state(c.buyer.token, id, statement({ basedOn: randomUUID() }))).json())).toEqual([`basedOn:${SUBCONTRACT_ERRORS.statementChanged}`]);
      for (const percent of [-1, 101]) {
        expect(fields((await state(c.buyer.token, id, statement({ basedOn: first.id, percent }))).json())).toEqual([`percent:${SUBCONTRACT_ERRORS.percentRange}`]);
      }
      for (const reason of [undefined, null]) {
        const down = await state(c.buyer.token, id, statement({ basedOn: first.id, percent: 50, reason }));
        expect(down.statusCode).toBe(400);
        expect(fields(down.json())).toEqual([`reason:${SUBCONTRACT_ERRORS.percentDownNeedsReason}`]);
      }
      expect(fields((await state(c.buyer.token, id, statement({ basedOn: first.id, percent: 50, reason: '   ' }))).json())).toEqual([`reason:${SUBCONTRACT_ERRORS.invalid}`]);
      // Plain text, over lines if need be: a character that hides or turns the text is refused.
      const hidden = await state(c.buyer.token, id, statement({ basedOn: first.id, percent: 50, reason: `a${String.fromCharCode(0x202e)}b` }));
      expect(hidden.statusCode).toBe(400);
      expect((hidden.json() as { errors: { field: string }[] }).errors.map((error) => error.field)).toEqual(['reason']);
      for (const on of ['2026-02-30', 'hier', siteToday(new Date(Date.now() + 86_400_000))]) {
        expect(fields((await state(c.buyer.token, id, statement({ basedOn: first.id, percent: 70, on }))).json())).toEqual([`on:${SUBCONTRACT_ERRORS.invalid}`]);
      }
      expect((await state(c.buyer.token, id, statement({ basedOn: first.id, percent: 50, reason: 'Bordures reprises\nsur 40 m' }))).statusCode).toBe(201);
      expect(await h.base.subcontractStatement.count({ where: { subcontractId: id } })).toBe(2);
      await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
      expect(fields((await state(c.buyer.token, id, statement({ basedOn: null }))).json())).toEqual([`worksiteId:${SUBCONTRACT_ERRORS.worksiteCompleted}`]);
    });

    it('gives the same author’s statement back on this contract before any rule; any other use of the key 409', async () => {
      const c = await aCompany();
      const id = await created(c);
      const otherContract = await created(c);
      const sent = statement();
      const kept = (await state(c.buyer.token, id, sent)).json() as ISubcontractCreated;
      // Overtaken by another since: the one that request wrote is given back all the same.
      expect((await state(c.buyer.token, id, statement({ basedOn: kept.id, percent: sent.percent + 1 }))).statusCode).toBe(201);
      const again = await state(c.buyer.token, id, sent);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ id: kept.id, replayed: true });
      for (const reply of [await state(c.orderer.token, id, sent), await state(c.buyer.token, otherContract, sent)]) {
        expect(reply.statusCode).toBe(409);
        expect(fields(reply.json())).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
        expect(reply.body).not.toContain(kept.id);
      }
      // Without the right: the first sending's answer, the key not read.
      const fresh = await state(c.reader.token, id, statement());
      const replayed = await state(c.reader.token, id, sent);
      expect([fresh.statusCode, replayed.statusCode]).toEqual([403, 403]);
      expect(replayed.json()).toEqual(fresh.json());
      // A contract keyed alike: another namespace, no conflict.
      expect((await create(c.buyer.token, c.first.id, await contract(c, { requestId: sent.requestId }))).statusCode).toBe(201);
    });

    it('refuses the key sent again with another percent, day or reason — 409 with no id, the statement as first kept', async () => {
      const c = await aCompany();
      const id = await created(c);
      const sent = statement({ percent: 40 });
      const kept = (await state(c.buyer.token, id, sent)).json() as ISubcontractCreated;
      const before = (await statementsOf(c.buyer.token, id)).json();
      for (const over of [{ percent: 45 }, { percent: 500 }, { on: '2026-12-01' }, { reason: 'Reprise' }]) {
        const corrected = await state(c.buyer.token, id, { ...sent, ...over });
        expect(corrected.statusCode).toBe(409);
        expect(fields(corrected.json())).toEqual([`requestId:${SUBCONTRACT_ERRORS.requestIdTaken}`]);
        expect(corrected.body).not.toContain(kept.id);
      }
      expect((await statementsOf(c.buyer.token, id)).json()).toEqual(before);
    });

    it('keeps one statement when two percents are sent at once under one key: the other is refused', async () => {
      const c = await aCompany();
      for (let round = 0; round < ROUNDS; round += 1) {
        const id = await created(c);
        const sent = statement();
        const percents = [40, 45];
        const replies = await atOnce(percents.map((percent) => () => state(c.buyer.token, id, { ...sent, percent })));
        const codes = replies.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0));
        expect([...codes].sort()).toEqual([201, 409]);
        expect(await h.base.subcontractStatement.findMany({ where: { subcontractId: id }, select: { percent: true } })).toEqual([{ percent: percents[codes.indexOf(201)]! }]);
      }
    });

    it('takes one of two statements based on the same last one, sent at once; and one of the same sent twice', async () => {
      const c = await aCompany();
      const id = await created(c);
      const both = await atOnce([() => state(c.buyer.token, id, statement({ percent: 30 })), () => state(c.orderer.token, id, statement({ percent: 35 }))]);
      expect(both.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0)).sort()).toEqual([201, 409]);
      const last = ((await statementsOf(c.buyer.token, id)).json() as ISubcontractStatement[])[0]!;
      const sent = statement({ basedOn: last.id, percent: 45 });
      const twice = await atOnce([() => state(c.buyer.token, id, sent), () => state(c.buyer.token, id, sent)]);
      expect(twice.map((reply) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0)).sort()).toEqual([200, 201]);
      expect(await h.base.subcontractStatement.count({ where: { subcontractId: id } })).toBe(2);
    });

    it('never lets an amendment go below a statement written at the same time', async () => {
      for (let round = 0; round < 5; round += 1) {
        const c = await aCompany();
        const id = await created(c);
        await atOnce([
          () => patch(c.buyer.token, id, { version: 1, amount: 10_000_000, amendmentReason: 'Réduit' }),
          () => state(c.buyer.token, id, statement({ percent: 50 })),
        ]);
        const { amount } = await h.base.subcontract.findUniqueOrThrow({ where: { id } });
        const stated = await h.base.subcontractStatement.findMany({ where: { subcontractId: id } });
        expect(stated.every((one) => one.amount <= amount)).toBe(true);
      }
    });

    it('orders the statements by their writing, to the millisecond, whatever the clock', async () => {
      const c = await aCompany();
      const id = await created(c);
      let basedOn: string | null = null;
      for (const percent of [10, 20, 30, 40, 50, 60]) {
        const reply = await state(c.buyer.token, id, statement({ basedOn, percent }));
        expect(reply.statusCode).toBe(201);
        basedOn = (reply.json() as ISubcontractCreated).id;
      }
      const read = (await statementsOf(c.buyer.token, id)).json() as ISubcontractStatement[];
      expect(read.map((one) => one.percent)).toEqual([60, 50, 40, 30, 20, 10]);
      const times = (await h.base.subcontractStatement.findMany({ where: { subcontractId: id }, orderBy: { receivedAt: 'asc' } })).map((one) => one.receivedAt.getTime());
      expect(new Set(times).size).toBe(times.length);
    });

    it('answers 404 on both routes for a contract unknown, another company’s or out of reach', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const theirs = await created(b);
      const ours = (await create(c.buyer.token, c.second.id, await contract(c, { taskIds: [(await c.task(c.second.id)).id] }))).json() as ISubcontractCreated;
      for (const id of [randomUUID(), theirs, ours.id]) {
        for (const reply of [await state(c.orderer.token, id, statement()), await statementsOf(c.orderer.token, id)]) {
          expect(reply.statusCode).toBe(404);
          expect(reply.json()).toMatchObject({ message: `Subcontract with id ${id} not found` });
        }
      }
      expect(await h.base.subcontractStatement.count({ where: { subcontractId: { in: [theirs, ours.id] } } })).toBe(0);
    });
  });

  describe('a payment linked to its contract (docs/35 §3.4)', () => {
    const pay = (token: string, worksiteId: string, over: Record<string, unknown> = {}) =>
      send(token, 'POST', `/worksites/${worksiteId}/expenses`, { type: ExpenseType.SUBCONTRACTING, amount: 5_000_000, spentOn: '2026-12-05', paidFrom: ExpensePaidFrom.COMPANY, ...over });

    it('records a subcontracting payment against a contract of its worksite, read back and counted as paid', async () => {
      const c = await aCompany();
      const id = await created(c);
      const payer = await c.holding(0, [{ permissions: [Permission.EXPENSE_RECORD, Permission.PURCHASE_READ], worksiteIds: [c.first.id] }]);
      const reply = await pay(payer.token, c.first.id, { subcontractId: id });
      expect(reply.statusCode).toBe(201);
      expect((reply.json() as IExpense).subcontractId).toBe(id);
      const [read] = (await list(c.buyer.token, c.first.id)).json() as ISubcontract[];
      expect(read).toMatchObject({ paid: 5_000_000, due: -5_000_000 });
      // Without a contract: as before.
      const loose = await pay(payer.token, c.first.id);
      expect(loose.statusCode).toBe(201);
      expect((loose.json() as IExpense).subcontractId).toBeNull();
    });

    it('refuses a contract on another kind before writing; 404 for one unknown, another worksite’s or company’s, or not read under purchase:read', async () => {
      const c = await aCompany();
      const b = await aCompany();
      const id = await created(c);
      const payer = await c.holding(0, [{ permissions: [Permission.EXPENSE_RECORD, Permission.PURCHASE_READ], worksiteIds: [c.first.id, c.second.id] }]);
      const mismatch = await pay(payer.token, c.first.id, { type: ExpenseType.MATERIALS, subcontractId: id });
      expect(mismatch.statusCode).toBe(400);
      expect(fields(mismatch.json())).toEqual([`subcontractId:${SUBCONTRACT_ERRORS.expenseSubcontractMismatch}`]);
      for (const subcontractId of [randomUUID(), await created(b)]) {
        expect((await pay(payer.token, c.first.id, { subcontractId })).statusCode).toBe(404);
      }
      expect((await pay(payer.token, c.second.id, { subcontractId: id })).statusCode).toBe(404);
      const blind = await c.holding(2, [{ permissions: [Permission.EXPENSE_RECORD], worksiteIds: [c.first.id] }]);
      const unread = await pay(blind.token, c.first.id, { subcontractId: id });
      expect(unread.statusCode).toBe(404);
      expect(unread.json()).toMatchObject({ message: `Subcontract with id ${id} not found` });
      expect(await h.base.expense.count({ where: { organizationId: c.organizationId } })).toBe(0);
    });

    it('reads the right on the contract’s own worksite: purchase:read on another one only, a 404 and nothing written', async () => {
      const c = await aCompany();
      const id = await created(c);
      const payer = await c.holding(0, [
        { permissions: [Permission.EXPENSE_RECORD], worksiteIds: [c.first.id] },
        { permissions: [Permission.PURCHASE_READ], worksiteIds: [c.second.id] },
      ]);
      const refused = await pay(payer.token, c.first.id, { subcontractId: id });
      expect(refused.statusCode).toBe(404);
      expect(refused.json()).toMatchObject({ message: `Subcontract with id ${id} not found` });
      expect(await h.base.expense.count({ where: { organizationId: c.organizationId } })).toBe(0);
      // The same payment without naming it is theirs to enter.
      expect((await pay(payer.token, c.first.id)).statusCode).toBe(201);
    });

    it('takes a payment against a contract of a worksite completed since: a balance is often paid after', async () => {
      const c = await aCompany();
      const id = await created(c);
      const payer = await c.holding(0, [{ permissions: [Permission.EXPENSE_RECORD, Permission.PURCHASE_READ], worksiteIds: [c.first.id] }]);
      await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
      const reply = await pay(payer.token, c.first.id, { subcontractId: id });
      expect(reply.statusCode).toBe(201);
      expect((reply.json() as IExpense).subcontractId).toBe(id);
    });

    it('answers a contract of another worksite that reaches the insert as unknown, never a 500', async () => {
      const c = await aCompany();
      const id = await created(c);
      const expense = NewExpense.create({
        id: randomUUID(),
        organizationId: c.organizationId,
        worksiteId: c.second.id,
        recordedBy: { id: c.buyer.id, label: 'Karim' },
        data: { type: ExpenseType.SUBCONTRACTING, amount: 1_000, spentOn: '2026-12-05', paidFrom: ExpensePaidFrom.COMPANY, subcontractId: id },
      });
      await expect(h.as(c.organizationId, () => new ExpenseRepository(h.prisma).record(expense))).rejects.toBeInstanceOf(ResourceNotFoundException);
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

  describe('an author erased', () => {
    it('reads a statement and an amendment back unnamed once their author is erased — both kept', async () => {
      const c = await aCompany();
      const id = await created(c);
      await stated(c, id, 10, 8_000_000, c.accounts[2]!.id);
      await h.base.subcontractAmendment.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, subcontractId: id, previousAmount: 80_000_000n, amount: 90_000_000n, reason: 'Prolongé', byId: c.accounts[2]!.id } });
      await h.base.userAccess.deleteMany({ where: { userId: c.accounts[2]!.id } });
      await h.base.user.delete({ where: { id: c.accounts[2]!.id } });
      const [read] = (await list(c.buyer.token, c.first.id)).json() as ISubcontract[];
      expect(read!.lastStatement).toEqual({ percent: 10, on: '2026-12-10', byLabel: null });
      const [amendment] = (await amendments(c.buyer.token, id)).json() as ISubcontractAmendment[];
      expect(amendment).toMatchObject({ amount: 90_000_000, byLabel: null });
    });
  });
});
