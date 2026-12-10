import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, UserRole, type IPutWorksiteContract, type IWorksiteContract, type IWorksiteContractAmounts } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import {
  GetWorksiteContractAmountsHandler,
  GetWorksiteContractHandler,
  PutWorksiteContractAmountsHandler,
  PutWorksiteContractHandler,
} from '../../src/app/contract/application/worksite-contract.handlers';
import { WORKSITE_CONTRACT_PORT } from '../../src/app/contract/domain/worksite-contract.port';
import { WorksiteContractRepository } from '../../src/app/contract/infrastructure/worksite-contract.repository';
import { WorksiteContractController } from '../../src/app/contract/presentation/worksite-contract.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { ValidationException } from '../../src/app/shared/presentation/exceptions/validation.exception';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-market-sheet-put-spec-2b9f';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };

const SHEET: IPutWorksiteContract = {
  label: 'Aménagement des voiries communales',
  tenderNumber: 'AO 03/2027',
  lot: 'Lot 2',
  durationDays: 120,
  orderToStartDate: '2027-02-01',
  vatPermille: 190,
  retentionPermille: 50,
  performanceBondPermille: 30,
  penaltyPerDayDivisor: 2000,
  penaltyCapPermille: 50,
  warrantyMonths: 12,
  priceRevision: false,
};

/**
 * A worksite's market sheet (docs/28, step 5), its facts, through HTTP with
 * the real guards, the tenant filter and Postgres.
 */
describe('a worksite’s market sheet, its facts written, through HTTP', () => {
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
      controllers: [WorksiteContractController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: WORKSITE_CONTRACT_PORT, useValue: new WorksiteContractRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetWorksiteContractHandler,
        PutWorksiteContractHandler,
        GetWorksiteContractAmountsHandler,
        PutWorksiteContractAmountsHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // As `main.ts` does: a field refused is named by its own name.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: (errors) =>
          new ValidationException(errors.map((err) => ({ field: err.property, code: `form.errors.${err.property}.${Object.keys(err.constraints ?? {})[0] ?? 'invalid'}`, message: 'x' }))),
      }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with two worksites: a holder of the schedule and a reader, both of the first only. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress' } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    return {
      organizationId,
      first,
      second,
      admin: accounts[0]!.id,
      manager: await holding(1, [Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE]),
      reader: await holding(2, [Permission.CONTRACT_READ]),
      budget: await holding(3, [Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE, Permission.BUDGET_READ]),
      budgetReader: await holding(4, [Permission.CONTRACT_READ, Permission.BUDGET_READ]),
    };
  }

  const call = (token: string, method: 'GET' | 'PUT', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const sheetOf = (worksiteId: string) => `/worksites/${worksiteId}/contract`;
  const amountsOf = (worksiteId: string) => `/worksites/${worksiteId}/contract/amounts`;
  const refusal = (reply: { json: () => unknown }) => (reply.json() as Refusal).errors.map(({ field, code }) => ({ field, code }));
  async function lockWaits(): Promise<number> {
    const [row] = await h.base.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`;
    return row?.n ?? 0;
  }

  it('creates the sheet, then replaces its facts with the copy it was read on — texts trimmed, blank ones null', async () => {
    const c = await aCompany();
    const created = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, label: '  Voiries  ', lot: '   ' });
    expect(created.statusCode).toBe(201);
    const sheet = created.json() as IWorksiteContract;
    expect(sheet).toMatchObject({ worksiteId: c.first.id, label: 'Voiries', lot: null, durationDays: 120, contractualEndDate: '2027-05-31', sources: {} });
    expect(sheet).not.toHaveProperty('amountExclTax');
    const read = await call(c.reader, 'GET', sheetOf(c.first.id));
    expect(read.json()).toEqual(sheet);

    const replaced = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, expectedUpdatedAt: sheet.updatedAt, durationDays: null });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({ label: SHEET.label, lot: 'Lot 2', durationDays: null, contractualEndDate: null });
    const row = await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } });
    expect(row.amountExclTax).toBeNull();
  });

  it('moves the facts’ date only — never the amount’s, which a reader without budget:read must not see move', async () => {
    const c = await aCompany();
    const created = (await call(c.manager, 'PUT', sheetOf(c.first.id), SHEET)).json() as IWorksiteContract;
    const before = await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const replaced = (await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, expectedUpdatedAt: created.updatedAt, lot: 'Lot 3' })).json() as IWorksiteContract;
    const after = await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } });
    expect(new Date(replaced.updatedAt).getTime()).toBeGreaterThan(new Date(created.updatedAt).getTime());
    expect(after.amountUpdatedAt.getTime()).toBe(before.amountUpdatedAt.getTime());
  });

  it('refuses a fact left out, by its own name, and takes null to clear one', async () => {
    const c = await aCompany();
    const { warrantyMonths: _left, ...without } = SHEET;
    const missing = await call(c.manager, 'PUT', sheetOf(c.first.id), without);
    expect(missing.statusCode).toBe(400);
    expect(refusal(missing).map((error) => error.field)).toEqual(['warrantyMonths']);
    for (const [field, value] of [['vatPermille', 1001], ['penaltyPerDayDivisor', 0], ['durationDays', 1.5], ['orderToStartDate', '2027-02-30'], ['label', '   ']] as const) {
      const out = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, [field]: value });
      expect(out.statusCode, field).toBe(400);
      expect(refusal(out).map((error) => error.field), field).toEqual([field]);
    }
    const cleared = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, tenderNumber: null, vatPermille: null, priceRevision: null });
    expect(cleared.statusCode).toBe(201);
    expect(cleared.json()).toMatchObject({ tenderNumber: null, vatPermille: null, priceRevision: null });
  });

  it('refuses a change made on a stale copy, and a creation over a sheet that exists — never writes over it', async () => {
    const c = await aCompany();
    const first = (await call(c.manager, 'PUT', sheetOf(c.first.id), SHEET)).json() as IWorksiteContract;
    const again = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, label: 'Autre' });
    expect(again.statusCode).toBe(409);
    expect(refusal(again)).toEqual([{ field: 'expectedUpdatedAt', code: 'form.errors.stale' }]);
    await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, expectedUpdatedAt: first.updatedAt, lot: 'Lot 3' });
    const stale = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, expectedUpdatedAt: first.updatedAt, lot: 'Lot 4' });
    expect(stale.statusCode).toBe(409);
    expect((await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } })).lot).toBe('Lot 3');
  });

  it('tells the second of two creations at once, which waited on the first: 409, the first stands', async () => {
    const c = await aCompany();
    let release!: () => void;
    let holding = false;
    const creating = h.base.$transaction(
      async (tx) => {
        await tx.worksiteContract.create({ data: { worksiteId: c.first.id, organizationId: c.organizationId, label: 'La première', updatedById: c.admin } });
        holding = true;
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 20_000 },
    );
    await vi.waitFor(() => expect(holding).toBe(true));
    const second = call(c.manager, 'PUT', sheetOf(c.first.id), SHEET);
    await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
    release();
    await creating;
    const reply = await second;
    expect(reply.statusCode).toBe(409);
    expect(refusal(reply)).toEqual([{ field: 'expectedUpdatedAt', code: 'form.errors.stale' }]);
    expect((await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } })).label).toBe('La première');
  });

  it('asks for contract:manage on the worksite itself, and leaves a completed worksite’s sheet as it is', async () => {
    const c = await aCompany();
    expect((await call(c.reader, 'PUT', sheetOf(c.first.id), SHEET)).statusCode).toBe(403);
    expect((await call(c.manager, 'PUT', sheetOf(c.second.id), SHEET)).statusCode).toBe(404);
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const closed = await call(c.manager, 'PUT', sheetOf(c.first.id), SHEET);
    expect(closed.statusCode).toBe(409);
    expect(refusal(closed)).toEqual([{ field: 'worksiteId', code: 'form.errors.worksiteCompleted' }]);
    expect(await h.base.worksiteContract.count({ where: { worksiteId: c.first.id } })).toBe(0);
  });

  it('drops the source of a fact changed by hand, keeps the others', async () => {
    const c = await aCompany();
    const sheet = (await call(c.manager, 'PUT', sheetOf(c.first.id), SHEET)).json() as IWorksiteContract;
    const file = await h.base.storedFile.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, storageKey: `k-${randomUUID()}`, kind: 'report', contentType: 'application/pdf', size: 1, originalName: 'dao.pdf', uploadedById: c.admin },
    });
    await h.base.worksiteContractSource.createMany({
      data: (['label', 'durationDays', 'amountExclTax'] as const).map((field, index) => ({ worksiteId: c.first.id, organizationId: c.organizationId, field, fileId: file.id, page: index + 1 })),
    });
    const read = (await call(c.reader, 'GET', sheetOf(c.first.id))).json() as IWorksiteContract;
    expect(read.sources).toEqual({ label: { fileId: file.id, page: 1, unit: 'page' }, durationDays: { fileId: file.id, page: 2, unit: 'page' } });
    const changed = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, expectedUpdatedAt: sheet.updatedAt, durationDays: 90 });
    expect((changed.json() as IWorksiteContract).sources).toEqual({ label: { fileId: file.id, page: 1, unit: 'page' } });
    // The amount's source is not the facts' to drop.
    expect(await h.base.worksiteContractSource.count({ where: { worksiteId: c.first.id, field: 'amountExclTax' } })).toBe(1);
  });

  it('refuses an expectedUpdatedAt sent as null, never read as a creation', async () => {
    const c = await aCompany();
    const reply = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, expectedUpdatedAt: null });
    expect(reply.statusCode).toBe(400);
    expect(refusal(reply).map((error) => error.field)).toEqual(['expectedUpdatedAt']);
    expect(await h.base.worksiteContract.count({ where: { worksiteId: c.first.id } })).toBe(0);
  });

  it('refuses a key that is not a fact — the company, the worksite or the amount — and writes nothing', async () => {
    const c = await aCompany();
    for (const key of ['organizationId', 'worksiteId', 'amountExclTax', 'amountUpdatedAt']) {
      const reply = await call(c.manager, 'PUT', sheetOf(c.first.id), { ...SHEET, [key]: key === 'amountExclTax' ? 1 : randomUUID() });
      expect(reply.statusCode, key).toBe(400);
    }
    expect(await h.base.worksiteContract.count({ where: { worksiteId: c.first.id } })).toBe(0);
  });

  describe('its amounts, under budget:read', () => {
    it('reads null without a sheet, and refuses an amount before the facts: 409 none', async () => {
      const c = await aCompany();
      const read = await call(c.budget, 'GET', amountsOf(c.first.id));
      expect(read.statusCode).toBe(200);
      expect(read.body).toBe('null');
      const early = await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: new Date().toISOString(), amountExclTax: 1_000 });
      expect(early.statusCode).toBe(409);
      expect(refusal(early)).toEqual([{ field: 'worksiteId', code: 'worksiteContract.errors.none' }]);
      expect((await call(c.budget, 'GET', amountsOf(c.second.id))).statusCode).toBe(404);
    });

    it('writes the amount and works the rest out from the sheet’s rates — never moving the facts’ date', async () => {
      const c = await aCompany();
      const facts = (await call(c.budget, 'PUT', sheetOf(c.first.id), SHEET)).json() as IWorksiteContract;
      const empty = (await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts;
      expect(empty).toMatchObject({ amountExclTax: null, vat: null, amountInclTax: null, source: null });
      await new Promise((resolve) => setTimeout(resolve, 5));
      const written = await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: empty.updatedAt, amountExclTax: 700_000_000 });
      expect(written.statusCode).toBe(200);
      const amounts = written.json() as IWorksiteContractAmounts;
      expect(amounts).toMatchObject({
        amountExclTax: 700_000_000,
        vat: 133_000_000,
        amountInclTax: 833_000_000,
        performanceBond: 21_000_000,
        retention: 35_000_000,
        penaltyPerDay: 350_000,
        penaltyCap: 35_000_000,
        source: null,
      });
      expect(new Date(amounts.updatedAt).getTime()).toBeGreaterThan(new Date(empty.updatedAt).getTime());
      expect(await call(c.budget, 'GET', amountsOf(c.first.id)).then((reply) => reply.json())).toEqual(amounts);
      // The facts, and their date, as they were: a reader without budget:read sees nothing move.
      const after = (await call(c.reader, 'GET', sheetOf(c.first.id))).json() as IWorksiteContract;
      expect(after).toEqual(facts);
      expect(after).not.toHaveProperty('amountExclTax');
      // And null clears it.
      const cleared = await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: amounts.updatedAt, amountExclTax: null });
      expect(cleared.json()).toMatchObject({ amountExclTax: null, vat: null });
    });

    it('takes only the amounts’ own date: a stale one, or the facts’, is refused', async () => {
      const c = await aCompany();
      const facts = (await call(c.budget, 'PUT', sheetOf(c.first.id), SHEET)).json() as IWorksiteContract;
      const read = (await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts;
      await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: read.updatedAt, amountExclTax: 1_000 });
      for (const expectedUpdatedAt of [read.updatedAt, facts.updatedAt]) {
        const stale = await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt, amountExclTax: 2_000 });
        expect(stale.statusCode).toBe(409);
        expect(refusal(stale)).toEqual([{ field: 'expectedUpdatedAt', code: 'form.errors.stale' }]);
      }
      expect((await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } })).amountExclTax).toBe(1_000n);
    });

    it('refuses the amount left out, out of bounds, or with no date, by name', async () => {
      const c = await aCompany();
      await call(c.budget, 'PUT', sheetOf(c.first.id), SHEET);
      const { updatedAt } = (await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts;
      for (const [body, field] of [
        [{ expectedUpdatedAt: updatedAt }, 'amountExclTax'],
        [{ expectedUpdatedAt: updatedAt, amountExclTax: -1 }, 'amountExclTax'],
        [{ expectedUpdatedAt: updatedAt, amountExclTax: 1.5 }, 'amountExclTax'],
        [{ expectedUpdatedAt: updatedAt, amountExclTax: 1e12 + 1 }, 'amountExclTax'],
        [{ amountExclTax: 1 }, 'expectedUpdatedAt'],
        [{ expectedUpdatedAt: null, amountExclTax: 1 }, 'expectedUpdatedAt'],
      ] as const) {
        const reply = await call(c.budget, 'PUT', amountsOf(c.first.id), body);
        expect(reply.statusCode, JSON.stringify(body)).toBe(400);
        expect(refusal(reply).map((error) => error.field), JSON.stringify(body)).toEqual([field]);
      }
    });

    it('asks for budget:read with contract:read to read, and with contract:manage to write, on the worksite itself', async () => {
      const c = await aCompany();
      await call(c.budget, 'PUT', sheetOf(c.first.id), SHEET);
      const { updatedAt } = (await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts;
      const body = { expectedUpdatedAt: updatedAt, amountExclTax: 1_000 };
      expect((await call(c.reader, 'GET', amountsOf(c.first.id))).statusCode).toBe(403);
      expect((await call(c.manager, 'GET', amountsOf(c.first.id))).statusCode).toBe(403);
      expect((await call(c.budgetReader, 'GET', amountsOf(c.first.id))).statusCode).toBe(200);
      expect((await call(c.manager, 'PUT', amountsOf(c.first.id), body)).statusCode).toBe(403);
      expect((await call(c.budgetReader, 'PUT', amountsOf(c.first.id), body)).statusCode).toBe(403);
      expect((await call(c.budget, 'PUT', amountsOf(c.second.id), body)).statusCode).toBe(404);
      expect((await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } })).amountExclTax).toBeNull();
      await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
      const closed = await call(c.budget, 'PUT', amountsOf(c.first.id), body);
      expect(closed.statusCode).toBe(409);
      expect(refusal(closed)).toEqual([{ field: 'worksiteId', code: 'form.errors.worksiteCompleted' }]);
    });

    it('shows the amount’s source, and drops it only when the amount changes by hand', async () => {
      const c = await aCompany();
      await call(c.budget, 'PUT', sheetOf(c.first.id), SHEET);
      let { updatedAt } = (await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts;
      updatedAt = ((await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: updatedAt, amountExclTax: 5_000 })).json() as IWorksiteContractAmounts).updatedAt;
      const file = await h.base.storedFile.create({
        data: { organizationId: c.organizationId, worksiteId: c.first.id, storageKey: `k-${randomUUID()}`, kind: 'report', contentType: 'application/pdf', size: 1, originalName: 'dao.pdf', uploadedById: c.admin },
      });
      await h.base.worksiteContractSource.createMany({
        data: (['amountExclTax', 'label'] as const).map((field, index) => ({ worksiteId: c.first.id, organizationId: c.organizationId, field, fileId: file.id, page: index + 3 })),
      });
      expect(((await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts).source).toEqual({ fileId: file.id, page: 3, unit: 'page' });
      const same = (await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: updatedAt, amountExclTax: 5_000 })).json() as IWorksiteContractAmounts;
      expect(same.source).toEqual({ fileId: file.id, page: 3, unit: 'page' });
      const changed = (await call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: same.updatedAt, amountExclTax: 6_000 })).json() as IWorksiteContractAmounts;
      expect(changed.source).toBeNull();
      // The facts' sources are not the amount's to drop.
      expect(await h.base.worksiteContractSource.count({ where: { worksiteId: c.first.id, field: 'label' } })).toBe(1);
    });

    it('waits on a write of the facts holding the sheet, then reads its own date — never the facts’', async () => {
      const c = await aCompany();
      await call(c.budget, 'PUT', sheetOf(c.first.id), SHEET);
      const { updatedAt } = (await call(c.budget, 'GET', amountsOf(c.first.id))).json() as IWorksiteContractAmounts;
      let release!: () => void;
      let holding = false;
      const factsWrite = h.base.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "public"."worksite_contracts" WHERE "worksite_id" = ${c.first.id}::uuid FOR UPDATE`;
          await tx.worksiteContract.update({ where: { worksiteId: c.first.id }, data: { lot: 'Lot 9', updatedAt: new Date() } });
          holding = true;
          await new Promise<void>((resolve) => (release = resolve));
        },
        { timeout: 20_000 },
      );
      await vi.waitFor(() => expect(holding).toBe(true));
      const amount = call(c.budget, 'PUT', amountsOf(c.first.id), { expectedUpdatedAt: updatedAt, amountExclTax: 9_000 });
      await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
      release();
      await factsWrite;
      const reply = await amount;
      expect(reply.statusCode).toBe(200);
      const row = await h.base.worksiteContract.findUniqueOrThrow({ where: { worksiteId: c.first.id } });
      expect(row).toMatchObject({ lot: 'Lot 9', amountExclTax: 9_000n });
    });
  });

});
