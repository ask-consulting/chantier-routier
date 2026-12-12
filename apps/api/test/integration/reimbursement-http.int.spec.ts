import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, REIMBURSEMENT_ERRORS, UserRole, type IReimbursement, type IReimbursementBalances, type IReimbursementDetail, type IMyReimbursements, siteToday } from '@chantia/shared';
import { PAYROLL_HANDLERS } from '../../src/app/payroll/application/payroll.handlers';
import { PAYROLL_PORT } from '../../src/app/payroll/domain/payroll.port';
import { PayrollRepository } from '../../src/app/payroll/infrastructure/payroll.repository';
import { PayrollController } from '../../src/app/payroll/presentation/payroll.controller';
import { REIMBURSEMENT_HANDLERS } from '../../src/app/reimbursement/application/reimbursement.handlers';
import { REIMBURSEMENT_PORT } from '../../src/app/reimbursement/domain/reimbursement.port';
import { ReimbursementRepository } from '../../src/app/reimbursement/infrastructure/reimbursement.repository';
import { ReimbursementController } from '../../src/app/reimbursement/presentation/reimbursement.controller';
import { MyReimbursementsController } from '../../src/app/reimbursement/presentation/my-reimbursements.controller';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ACCOUNT_WORKERS } from '../../src/app/shared/accounts/account-workers.port';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness, ROUNDS, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-reimbursement-spec-7c1d';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };

/**
 * Paying back what people advanced from their own pocket (docs/21, step E),
 * through HTTP with the real guards and Postgres: the balances, a paying back
 * never above what is owed — two at once included — and its cancellation.
 */
describe('paying people back, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();

  beforeAll(async () => {
    const directory = new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant));
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [ReimbursementController, PayrollController, MyReimbursementsController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: REIMBURSEMENT_PORT, useValue: new ReimbursementRepository(h.prisma) },
        { provide: PAYROLL_PORT, useValue: new PayrollRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: directory },
        { provide: ACCOUNT_NAMES, useValue: directory },
        { provide: ACCOUNT_WORKERS, useValue: directory },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...REIMBURSEMENT_HANDLERS,
        ...PAYROLL_HANDLERS,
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

  /** A company: who manages the pay, who only reads it, who holds nothing — and two who paid from their pocket. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([UserRole.ADMIN, UserRole.WORKER, UserRole.WORKER, UserRole.WORKER, UserRole.FOREMAN, UserRole.FOREMAN].map((role) => ({ role })));
    const site = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    const manager = await holding(1, [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE]);
    const reader = await holding(2, [Permission.PAYROLL_READ]);
    const nobody = await holding(3, []);
    const [sami, amel] = [accounts[4]!, accounts[5]!];
    const spent = (by: { id: string } | null, date: string, amount: bigint, extra: object = {}) =>
      h.base.expense.create({
        data: { organizationId, worksiteId: site.id, type: 'other', amount, date: new Date(`${date}T00:00:00Z`), paidFrom: 'own_pocket', recordedById: by?.id ?? null, recordedByLabel: by ? 'Saisi par' : null, ...extra },
      });
    const worker = await h.base.worker.create({ data: { organizationId, name: 'Sami' } });
    return { organizationId, accounts, site, manager, reader, nobody, sami, amel, spent, worker };
  }

  const send = (token: string, method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const payBack = (token: string, body: Partial<{ userId: string; amount: number; paidOn: string; via: string; clientId: string }>) =>
    send(token, 'POST', '/reimbursements', { amount: 10_000, paidOn: '2026-11-20', via: 'hand', clientId: randomUUID(), ...body });
  const codes = (reply: { json: () => unknown }) => (reply.json() as Refusal).errors.map((error) => error.code);

  it('gives everyone owed, from their own pocket only, the oldest paid back first — and what is owed to no one known', async () => {
    const c = await aCompany();
    await c.spent(c.sami, '2026-11-04', 20_000n);
    await c.spent(c.sami, '2026-11-10', 30_000n);
    await c.spent(c.sami, '2026-11-12', 99_000n, { cancelledAt: new Date(), cancelledById: c.sami.id, cancelledByLabel: 'x', cancelReason: 'double' });
    await c.spent(c.sami, '2026-11-13', 77_000n, { paidFrom: 'company' });
    await c.spent(c.amel, '2026-11-05', 5_000n);
    await c.spent(null, '2026-10-01', 8_000n);
    expect((await payBack(c.manager, { userId: c.sami.id, amount: 25_000 })).statusCode).toBe(201);

    const read = await send(c.reader, 'GET', '/reimbursements/balances');
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual<IReimbursementBalances>({
      balances: [
        { userId: c.sami.id, name: 'Test 4', workerId: null, ownPocketTotal: 50_000, reimbursedTotal: 25_000, owed: 25_000, since: '2026-11-10' },
        { userId: c.amel.id, name: 'Test 5', workerId: null, ownPocketTotal: 5_000, reimbursedTotal: 0, owed: 5_000, since: '2026-11-05' },
      ],
      unattributed: 8_000,
    });
    const detail = (await send(c.reader, 'GET', `/reimbursements/balances/${c.sami.id}`)).json() as IReimbursementDetail;
    expect(detail.expenses.map((expense) => [expense.spentOn, expense.amount, expense.worksiteName])).toEqual([
      ['2026-11-04', 20_000, 'RN7'],
      ['2026-11-10', 30_000, 'RN7'],
    ]);
    expect(detail.reimbursements).toMatchObject([{ amount: 25_000, via: 'hand', byLabel: 'Test 1', cancelledAt: null }]);

    // Never owed, another company's, or no one: 404 alike.
    const theirs = await aCompany();
    await theirs.spent(theirs.sami, '2026-11-04', 1_000n);
    for (const id of [c.accounts[1]!.id, theirs.sami.id, randomUUID()]) {
      expect((await send(c.reader, 'GET', `/reimbursements/balances/${id}`)).statusCode).toBe(404);
    }
    expect((await send(c.nobody, 'GET', '/reimbursements/balances')).statusCode).toBe(403);
    expect((await send(c.nobody, 'GET', `/reimbursements/balances/${c.sami.id}`)).statusCode).toBe(403);
  });

  it('keeps someone whose expenses were all cancelled after being paid back — below zero, shown, nothing more paid back', async () => {
    const c = await aCompany();
    const spent = await c.spent(c.sami, '2026-11-04', 20_000n);
    expect((await payBack(c.manager, { userId: c.sami.id, amount: 20_000 })).statusCode).toBe(201);
    await h.base.expense.update({ where: { id: spent.id }, data: { cancelledAt: new Date(), cancelledById: c.sami.id, cancelledByLabel: 'x', cancelReason: 'erreur' } });

    const [balance] = ((await send(c.reader, 'GET', '/reimbursements/balances')).json() as IReimbursementBalances).balances;
    expect(balance).toMatchObject({ userId: c.sami.id, ownPocketTotal: 0, reimbursedTotal: 20_000, owed: -20_000, since: null });
    // Owed once: nothing is owed now — never « no one by that id ».
    const refused = await payBack(c.manager, { userId: c.sami.id, amount: 1 });
    expect([refused.statusCode, codes(refused)]).toEqual([409, [REIMBURSEMENT_ERRORS.overOwed]]);
  });

  it('pays back only someone owed in the company — one answer otherwise — under both rights of the pay, company-wide', async () => {
    const c = await aCompany();
    await c.spent(c.sami, '2026-11-04', 20_000n);
    // Paid from the company, or from no one known: owed to no one.
    await c.spent(c.amel, '2026-11-13', 77_000n, { paidFrom: 'company' });
    await c.spent(null, '2026-10-01', 8_000n);

    // Someone never owed, another company's, or no one: one answer.
    const theirs = await aCompany();
    await theirs.spent(theirs.sami, '2026-11-04', 1_000n);
    for (const id of [c.accounts[1]!.id, c.amel.id, theirs.sami.id, randomUUID()]) {
      const refused = await payBack(c.manager, { userId: id, amount: 1 });
      expect([refused.statusCode, (refused.json() as Refusal).errors[0]]).toEqual([400, expect.objectContaining({ field: 'userId', code: REIMBURSEMENT_ERRORS.invalid })]);
    }
    // Managing the pay and reading it: neither alone pays back.
    expect((await payBack(c.reader, { userId: c.sami.id })).statusCode).toBe(403);
    expect((await payBack(c.nobody, { userId: c.sami.id })).statusCode).toBe(403);
    expect((await payBack(c.manager, { userId: c.sami.id, amount: 20_000 })).statusCode).toBe(201);
  });

  it('pays part of what is owed, never more; the same request again is the same paying back, another under its key refused', async () => {
    const c = await aCompany();
    await c.spent(c.sami, '2026-11-04', 50_000n);
    const key = randomUUID();
    const first = await payBack(c.manager, { userId: c.sami.id, amount: 20_000, clientId: key });
    expect(first.statusCode).toBe(201);
    const again = await payBack(c.manager, { userId: c.sami.id, amount: 20_000, clientId: key });
    expect([again.statusCode, (again.json() as IReimbursement).id]).toEqual([200, (first.json() as IReimbursement).id]);
    const other = await payBack(c.manager, { userId: c.sami.id, amount: 21_000, clientId: key });
    expect([other.statusCode, codes(other)]).toEqual([409, [REIMBURSEMENT_ERRORS.clientIdTaken]]);

    const above = await payBack(c.manager, { userId: c.sami.id, amount: 30_001 });
    expect([above.statusCode, codes(above)]).toEqual([409, [REIMBURSEMENT_ERRORS.overOwed]]);
    const later = await payBack(c.manager, { userId: c.sami.id, paidOn: '2999-01-01' });
    expect([later.statusCode, codes(later)]).toEqual([400, [REIMBURSEMENT_ERRORS.paidOnInFuture]]);
    const ancient = await payBack(c.manager, { userId: c.sami.id, paidOn: '2019-12-31' });
    expect([ancient.statusCode, (ancient.json() as Refusal).errors[0]]).toEqual([400, expect.objectContaining({ field: 'paidOn', code: REIMBURSEMENT_ERRORS.invalid })]);
    for (const body of [{ amount: 0 }, { amount: 1.5 }, { paidOn: '2026-02-30' }, { via: 'cash' }, { clientId: 'x' }]) {
      expect((await payBack(c.manager, { userId: c.sami.id, ...body })).statusCode).toBe(400);
    }
    expect((await payBack(c.manager, { userId: c.sami.id, amount: 30_000 })).statusCode).toBe(201);
    expect(await h.base.expenseReimbursement.count({ where: { userId: c.sami.id } })).toBe(2);
  });

  it('pays back no more than is owed when two pay back at once — under the company’s lock', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const c = await aCompany();
      await c.spent(c.sami, '2026-11-04', 50_000n);
      const both = await atOnce([1, 2].map(() => () => payBack(c.manager, { userId: c.sami.id, amount: 30_000 })));
      const statuses = both.map((one) => (one.status === 'fulfilled' ? one.value.statusCode : 0)).sort();
      expect(statuses).toEqual([201, 409]);
      const paid = await h.base.expenseReimbursement.aggregate({ where: { userId: c.sami.id, cancelledAt: null }, _sum: { amount: true } });
      expect(paid._sum.amount).toBe(30_000n);
    }
  });

  it('pays back through the pay only a worker’s account, in a month still open — and cancels it only then', async () => {
    const c = await aCompany();
    await c.spent(c.sami, '2026-10-04', 50_000n);
    const unlinked = await payBack(c.manager, { userId: c.sami.id, via: 'payroll', paidOn: '2026-10-20' });
    expect([unlinked.statusCode, codes(unlinked)]).toEqual([400, [REIMBURSEMENT_ERRORS.notAWorker]]);

    await h.base.user.update({ where: { id: c.sami.id }, data: { workerId: c.worker.id } });
    const through = await payBack(c.manager, { userId: c.sami.id, via: 'payroll', paidOn: '2026-10-20' });
    expect(through.statusCode).toBe(201);
    expect(await h.base.expenseReimbursement.findUniqueOrThrow({ where: { id: (through.json() as IReimbursement).id } })).toMatchObject({ workerId: c.worker.id });

    // October closed: through its pay, nothing more is paid back nor cancelled; by hand, still.
    await h.base.timesheet.create({
      data: { organizationId: c.organizationId, worksiteId: c.site.id, workerId: c.worker.id, date: new Date('2026-10-05T00:00:00Z'), hoursWorked: 8, present: true, payMode: 'day', rate: 40_000n, validatedAt: new Date() },
    });
    expect((await send(c.manager, 'POST', '/payroll/2026-10/close')).statusCode).toBe(200);
    const closed = await payBack(c.manager, { userId: c.sami.id, via: 'payroll', paidOn: '2026-10-21' });
    expect([closed.statusCode, codes(closed)]).toEqual([409, [REIMBURSEMENT_ERRORS.monthClosed]]);
    const kept = await send(c.manager, 'POST', `/reimbursements/${(through.json() as IReimbursement).id}/cancel`, { reason: 'erreur' });
    expect([kept.statusCode, codes(kept)]).toEqual([409, [REIMBURSEMENT_ERRORS.monthClosed]]);
    expect((await payBack(c.manager, { userId: c.sami.id, via: 'hand', paidOn: '2026-10-21' })).statusCode).toBe(201);
  });

  it('cancels a paying back once, with a reason and who did it — what it paid is owed again', async () => {
    const c = await aCompany();
    await c.spent(c.sami, '2026-11-04', 51_000n);
    const paid = (await payBack(c.manager, { userId: c.sami.id, amount: 50_000 })).json() as IReimbursement;
    const cancel = (id: string, reason: string) => send(c.manager, 'POST', `/reimbursements/${id}/cancel`, { reason });
    const key = randomUUID();
    const kept = (await payBack(c.manager, { userId: c.sami.id, amount: 1_000, clientId: key })).json() as IReimbursement;
    expect((await cancel(kept.id, 'erreur')).statusCode).toBe(200);
    // Sent again after it was cancelled: recorded once, so 200 — as it stands now, cancelled.
    const replayed = await payBack(c.manager, { userId: c.sami.id, amount: 1_000, clientId: key });
    expect([replayed.statusCode, (replayed.json() as IReimbursement).id, (replayed.json() as IReimbursement).cancelledAt]).toEqual([200, kept.id, expect.any(String)]);

    expect((await cancel(paid.id, '   ')).statusCode).toBe(400);
    const done = await cancel(paid.id, 'Saisi en double');
    expect([done.statusCode, done.json()]).toEqual([200, expect.objectContaining({ cancelReason: 'Saisi en double', cancelledByLabel: 'Test 1' })]);
    const twice = await cancel(paid.id, 'encore');
    expect([twice.statusCode, codes(twice)]).toEqual([409, [REIMBURSEMENT_ERRORS.alreadyCancelled]]);
    expect((await cancel(randomUUID(), 'x')).statusCode).toBe(404);
    // What it paid is owed again: the whole of it may be paid back anew.
    expect((await payBack(c.manager, { userId: c.sami.id, amount: 50_000 })).statusCode).toBe(201);

    // Another company's: as none.
    const theirs = await aCompany();
    expect((await send(theirs.manager, 'POST', `/reimbursements/${paid.id}/cancel`, { reason: 'x' })).statusCode).toBe(404);
  });

  it('keeps a paying back as recorded, in the database itself: only its cancellation, once, and never deleted', async () => {
    const c = await aCompany();
    await c.spent(c.sami, '2026-11-04', 50_000n);
    const paid = (await payBack(c.manager, { userId: c.sami.id, amount: 10_000 })).json() as IReimbursement;
    await expect(h.base.expenseReimbursement.update({ where: { id: paid.id }, data: { amount: 1n } })).rejects.toThrow(/only ever cancelled/);
    await expect(h.base.expenseReimbursement.update({ where: { id: paid.id }, data: { id: randomUUID() } })).rejects.toThrow(/only ever cancelled/);
    await expect(h.base.expenseReimbursement.delete({ where: { id: paid.id } })).rejects.toThrow(/never deleted/);
    await expect(
      h.base.expenseReimbursement.update({ where: { id: paid.id }, data: { cancelledAt: new Date() } }),
    ).rejects.toThrow(/ck_expense_reimbursements_cancelled/);
    // Through the pay, a worker of its own company only; never before the earliest day.
    const theirs = await aCompany();
    const row = { organizationId: c.organizationId, userId: c.sami.id, amount: 1n, via: 'payroll' as const, clientId: randomUUID(), byId: c.sami.id, byLabel: 'x' };
    await expect(h.base.expenseReimbursement.create({ data: { ...row, paidOn: new Date('2026-11-20T00:00:00Z'), workerId: theirs.worker.id } })).rejects.toThrow(
      /fk_expense_reimbursements_workers|Foreign key/,
    );
    await expect(h.base.expenseReimbursement.create({ data: { ...row, paidOn: new Date('2019-12-31T00:00:00Z'), workerId: c.worker.id } })).rejects.toThrow(
      /ck_expense_reimbursements_paid_on/,
    );
  });

  describe('GET /me/reimbursements', () => {
    const tokenOf = (organizationId: string, account: { id: string }) =>
      jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.FOREMAN, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const mine = async (token: string) => {
      const reply = await send(token, 'GET', '/me/reimbursements');
      expect(reply.statusCode).toBe(200);
      return reply.json() as IMyReimbursements;
    };

    it('answers each person their own, without any right — never another’s, in the company or out of it', async () => {
      const [c, other] = [await aCompany(), await aCompany()];
      await c.spent(c.sami, '2026-11-04', 20_000n, { label: 'Ciment' });
      await c.spent(c.amel, '2026-11-05', 7_000n);
      await other.spent(other.sami, '2026-11-06', 3_000n);
      expect((await payBack(c.manager, { userId: c.sami.id, amount: 5_000 })).statusCode).toBe(201);
      const cancelled = (await payBack(c.manager, { userId: c.sami.id, amount: 1_000 })).json() as IReimbursement;
      expect((await send(c.manager, 'POST', `/reimbursements/${cancelled.id}/cancel`, { reason: 'motif interne' })).statusCode).toBe(200);

      const sami = await mine(await tokenOf(c.organizationId, c.sami));
      expect(sami).toMatchObject({ ownPocketTotal: 20_000, reimbursedTotal: 5_000, owed: 15_000, since: '2026-11-04', expensesTruncated: false, advances: null });
      expect(sami.expenses).toEqual([expect.objectContaining({ spentOn: '2026-11-04', label: 'Ciment', amount: 20_000, worksiteName: 'RN7' })]);
      expect(sami.reimbursements.map(({ amount, cancelled: was }) => ({ amount, was }))).toEqual(expect.arrayContaining([{ amount: 5_000, was: false }, { amount: 1_000, was: true }]));
      expect(JSON.stringify(sami)).not.toMatch(/motif interne|byLabel|cancelReason|userId/);

      const amel = await mine(await tokenOf(c.organizationId, c.amel));
      expect(amel).toMatchObject({ ownPocketTotal: 7_000, reimbursedTotal: 0, reimbursements: [] });
      // The same person's id under another company: that company's own data only.
      const elsewhere = await mine(await tokenOf(other.organizationId, other.sami));
      expect(elsewhere).toMatchObject({ ownPocketTotal: 3_000, reimbursedTotal: 0 });
      // Someone who never paid: zeros, never a 404.
      expect(await mine(c.nobody)).toEqual({ ownPocketTotal: 0, reimbursedTotal: 0, owed: 0, since: null, expenses: [], expensesTruncated: false, reimbursements: [], advances: null });
    });

    it('shows the advances on my pay of the month while it is open, through my worker — none once it is closed', async () => {
      const c = await aCompany();
      await h.base.user.update({ where: { id: c.sami.id }, data: { workerId: c.worker.id } });
      const today = siteToday(new Date());
      const other = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Zied' } });
      const advance = (workerId: string, amount: bigint) =>
        h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.site.id, type: 'advance', amount, date: new Date(`${today}T00:00:00Z`), workerId, paidFrom: 'company' } });
      await advance(c.worker.id, 30_000n);
      await advance(other.id, 99_000n);
      const token = await tokenOf(c.organizationId, c.sami);
      expect((await mine(token)).advances).toEqual([{ date: today, amount: 30_000, worksiteName: 'RN7' }]);

      await h.base.payrollMonth.create({ data: { organizationId: c.organizationId, month: today.slice(0, 7), closedAt: new Date(), closedById: c.accounts[0]!.id } });
      expect((await mine(token)).advances).toEqual([]);
    });

    it('reads a worker of another company as no advance at all — even linked to my account behind the app’s back', async () => {
      const [a, b] = [await aCompany(), await aCompany()];
      const today = siteToday(new Date());
      // A link no write of the app makes: an account of A, a worker of B.
      await h.base.user.update({ where: { id: a.sami.id }, data: { workerId: b.worker.id } });
      await h.base.expense.create({
        data: { organizationId: b.organizationId, worksiteId: b.site.id, type: 'advance', amount: 30_000n, date: new Date(`${today}T00:00:00Z`), workerId: b.worker.id, paidFrom: 'company' },
      });
      await b.spent(b.sami, '2026-11-04', 20_000n);
      const read = await mine(await tokenOf(a.organizationId, a.sami));
      expect(read.advances).toEqual([]);
      expect(read).toMatchObject({ ownPocketTotal: 0, reimbursedTotal: 0, expenses: [], reimbursements: [] });
    });

    it('gives nothing of either company to a token that names one’s account and the other’s company', async () => {
      const [a, b] = [await aCompany(), await aCompany()];
      await a.spent(a.sami, '2026-11-04', 20_000n);
      await b.spent(b.sami, '2026-11-05', 9_000n);
      const reply = await send(await tokenOf(b.organizationId, a.sami), 'GET', '/me/reimbursements');
      // The account is no one in B: refused before any read.
      expect(reply.statusCode).toBe(401);
      expect(saidIn(reply.body)).not.toMatch(/20000|9000|2026-11-0[45]/);
    });
  });
});
