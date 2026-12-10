import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, UserRole, WORKSITE_CONTRACT_FIELDS, type IWorksiteContract, DOCX_CONTENT_TYPE, DOC_CONTENT_TYPE } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteContractHandler } from '../../src/app/contract/application/worksite-contract.handlers';
import { WORKSITE_CONTRACT_PORT } from '../../src/app/contract/domain/worksite-contract.port';
import { WorksiteContractRepository } from '../../src/app/contract/infrastructure/worksite-contract.repository';
import { WorksiteContractController } from '../../src/app/contract/presentation/worksite-contract.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-market-sheet-spec-7c1e';
const ISSUER = 'chantia-identity';

/** A sheet as the tender's clauses give it, written straight into the table: the write is the next step's. */
const SHEET = {
  label: 'Aménagement des voiries communales',
  tenderNumber: 'AO 03/2027',
  lot: 'Lot 2',
  durationDays: 120,
  orderToStartDate: new Date('2027-02-01T00:00:00Z'),
  vatPermille: 190,
  retentionPermille: 50,
  performanceBondPermille: 30,
  penaltyPerDayDivisor: 2000,
  penaltyCapPermille: 50,
  warrantyMonths: 12,
  priceRevision: false,
  amountExclTax: 700_000_000n,
};

/**
 * A worksite's market sheet (docs/28, step 5), its facts, through HTTP with
 * the real guards, the tenant filter and Postgres.
 */
describe('a worksite’s market sheet, its facts, through HTTP', () => {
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

  /** A company with two worksites: a reader of the schedule and someone without it, both of the first only. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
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
      noSchedule: await holding(1, [Permission.BUDGET_READ]),
      reader: await holding(2, [Permission.CONTRACT_READ]),
    };
  }

  const read = (token: string, worksiteId: string) => app.inject({ method: 'GET', url: `/worksites/${worksiteId}/contract`, headers: { authorization: `Bearer ${token}` } });
  const write = (c: { organizationId: string; first: { id: string }; admin: string }) =>
    h.base.worksiteContract.create({ data: { worksiteId: c.first.id, organizationId: c.organizationId, updatedById: c.admin, ...SHEET } });
  it('reads null for a worksite with no sheet — not an error — and 404 only for one out of reach', async () => {
    const c = await aCompany();
    const none = await read(c.reader, c.first.id);
    expect(none.statusCode).toBe(200);
    expect(none.json()).toBeNull();
    expect((await read(c.reader, c.second.id)).statusCode).toBe(404);
    const other = await aCompany();
    await write(other);
    expect((await read(c.reader, other.first.id)).statusCode).toBe(404);
    // A deleted worksite's sheet stays in the table, never in a read.
    await write(c);
    await h.base.worksite.update({ where: { id: c.first.id }, data: { deletedAt: new Date() } });
    expect((await read(c.reader, c.first.id)).statusCode).toBe(404);
  });

  it('reads the facts under contract:read — the end date worked out, never the amount', async () => {
    const c = await aCompany();
    const row = await write(c);
    const reply = await read(c.reader, c.first.id);
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({
      worksiteId: c.first.id,
      label: SHEET.label,
      tenderNumber: 'AO 03/2027',
      lot: 'Lot 2',
      durationDays: 120,
      orderToStartDate: '2027-02-01',
      contractualEndDate: '2027-05-31',
      vatPermille: 190,
      retentionPermille: 50,
      performanceBondPermille: 30,
      penaltyPerDayDivisor: 2000,
      penaltyCapPermille: 50,
      warrantyMonths: 12,
      priceRevision: false,
      sources: {},
      updatedAt: row.updatedAt.toISOString(),
    } satisfies IWorksiteContract);
    expect(JSON.stringify(reply.json())).not.toContain('700000000');
    expect((await read(c.noSchedule, c.first.id)).statusCode).toBe(403);
  });

  it('names where each fact was read, never the amount’s, and a file only of the same company and worksite', async () => {
    const c = await aCompany();
    await write(c);
    const file = (worksiteId: string) =>
      h.base.storedFile.create({
        data: { organizationId: c.organizationId, worksiteId, storageKey: `k-${randomUUID()}`, kind: 'report', contentType: 'application/pdf', size: 1, originalName: 'dao.pdf', uploadedById: c.admin },
      });
    const dao = await file(c.first.id);
    await h.base.worksiteContractSource.createMany({
      data: (['label', 'durationDays', 'amountExclTax'] as const).map((field, index) => ({ worksiteId: c.first.id, organizationId: c.organizationId, field, fileId: dao.id, page: index + 1 })),
    });
    // A Word document's « page » is a part of its text: said so, never « page 12 ».
    const word = await h.base.storedFile.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, storageKey: `k-${randomUUID()}`, kind: 'report', contentType: DOCX_CONTENT_TYPE, size: 1, originalName: 'cps.docx', uploadedById: c.admin },
    });
    await h.base.worksiteContractSource.create({ data: { worksiteId: c.first.id, organizationId: c.organizationId, field: 'lot', fileId: word.id, page: 12 } });
    // A .doc counts parts too; a source on an Excel means nothing — not shown.
    const old = await h.base.storedFile.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, storageKey: `k-${randomUUID()}`, kind: 'report', contentType: DOC_CONTENT_TYPE, size: 1, originalName: 'ccap.doc', uploadedById: c.admin },
    });
    const sheet = await h.base.storedFile.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, storageKey: `k-${randomUUID()}`, kind: 'report', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 1, originalName: 'bpu.xlsx', uploadedById: c.admin },
    });
    await h.base.worksiteContractSource.createMany({
      data: [
        { worksiteId: c.first.id, organizationId: c.organizationId, field: 'warrantyMonths', fileId: old.id, page: 3 },
        { worksiteId: c.first.id, organizationId: c.organizationId, field: 'tenderNumber', fileId: sheet.id, page: 1 },
      ],
    });
    expect(((await read(c.reader, c.first.id)).json() as IWorksiteContract).sources).toEqual({
      label: { fileId: dao.id, page: 1, unit: 'page' },
      durationDays: { fileId: dao.id, page: 2, unit: 'page' },
      lot: { fileId: word.id, page: 12, unit: 'part' },
      warrantyMonths: { fileId: old.id, page: 3, unit: 'part' },
    });
    await h.base.storedFile.deleteMany({ where: { id: { in: [word.id, old.id, sheet.id] } } });
    const elsewhere = await file(c.second.id);
    await expect(
      h.base.worksiteContractSource.create({ data: { worksiteId: c.first.id, organizationId: c.organizationId, field: 'lot', fileId: elsewhere.id, page: 1 } }),
    ).rejects.toThrow();
    await expect(
      h.base.worksiteContractSource.create({ data: { worksiteId: c.first.id, organizationId: c.organizationId, field: 'lot', fileId: dao.id, page: 10_001 } }),
    ).rejects.toThrow();
    // A file deleted takes its sources, never the facts.
    await h.base.storedFile.delete({ where: { id: dao.id } });
    const after = (await read(c.reader, c.first.id)).json() as IWorksiteContract;
    expect(after.sources).toEqual({});
    expect(after.label).toBe(SHEET.label);
  });

  it('refuses a sheet whose company is not its worksite’s — the sources rest on it', async () => {
    const c = await aCompany();
    const other = await aCompany();
    await expect(h.base.worksiteContract.create({ data: { worksiteId: c.first.id, organizationId: other.organizationId, updatedById: other.admin, ...SHEET } })).rejects.toThrow(
      /fk_worksite_contracts_worksites|Foreign key/,
    );
    expect(await h.base.worksiteContract.count({ where: { worksiteId: c.first.id } })).toBe(0);
  });

  it('keeps the field list of the shared contract in the table’s check, and its bounds', async () => {
    const [check] = await h.base.$queryRaw<{ def: string }[]>`SELECT pg_get_constraintdef(oid) AS "def" FROM pg_constraint WHERE conname = 'ck_worksite_contract_sources_field'`;
    expect([...check!.def.matchAll(/'([A-Za-z]+)'/g)].map((match) => match[1]).sort()).toEqual([...WORKSITE_CONTRACT_FIELDS].sort());
    const c = await aCompany();
    for (const over of [{ label: ' x' }, { vatPermille: 1001 }, { penaltyPerDayDivisor: 0 }, { durationDays: 0 }, { amountExclTax: -1n }]) {
      await expect(h.base.worksiteContract.create({ data: { worksiteId: c.first.id, organizationId: c.organizationId, updatedById: c.admin, ...SHEET, ...over } })).rejects.toThrow();
    }
  });
});
