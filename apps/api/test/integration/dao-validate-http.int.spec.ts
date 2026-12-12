import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DAO_IMPORT_LIMITS, DEMO_ORGANIZATION_ID, DOCX_CONTENT_TYPE, fitPlainText, MAX_FILE_BYTES, plainTextLength, Permission, UserRole, type IDaoImport, type IDaoProposal } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { WorksiteContractRepository } from '../../src/app/contract/infrastructure/worksite-contract.repository';
import { DeleteDaoImportHandler, GetDaoImportHandler } from '../../src/app/dao/application/dao-import.handlers';
import { PutDaoProposalHandler } from '../../src/app/dao/application/dao-proposal.handlers';
import { DaoUploadPurge } from '../../src/app/dao/application/dao-upload-purge.service';
import { ValidateDaoImportHandler } from '../../src/app/dao/application/dao-validation.handlers';
import { DAO_IMPORT_PORT } from '../../src/app/dao/domain/dao-import.port';
import { validationPlan } from '../../src/app/dao/domain/dao-validation';
import { ABANDONED_AFTER_MS, PrismaDaoImportQueue } from '../../src/app/dao/infrastructure/dao-import.queue';
import { DaoImportRepository } from '../../src/app/dao/infrastructure/dao-import.repository';
import { DaoImportController } from '../../src/app/dao/presentation/dao-import.controller';
import { FileStoreService } from '../../src/app/files/application/file-store.service';
import { BLOB_STORE, type BlobStore, FILE_STORE } from '../../src/app/files/domain/file.ports';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { harness, inTurn } from './harness';

/** A sheet's amount written as if changed meanwhile, when a test asks: what the validation must never let through. */
const amountGoesStale = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/app/contract/infrastructure/worksite-contract.repository', async (original) => {
  const actual = await original<typeof import('../../src/app/contract/infrastructure/worksite-contract.repository')>();
  return {
    ...actual,
    writeContractAmount: (...args: Parameters<typeof actual.writeContractAmount>) => (amountGoesStale.on ? Promise.resolve({ outcome: 'stale' as const }) : actual.writeContractAmount(...args)),
  };
});

const SECRET = 'test-only-secret-for-the-dao-validate-spec-4b2d';
const ISSUER = 'chantia-identity';
/** What one company may keep. */
const LIMIT = 10 * MAX_FILE_BYTES;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * A tender file's draft made a worksite (docs/29, PR 6b) through HTTP, with
 * the real guards, the tenant filter and Postgres: one transaction, sent again
 * after a cut finds its own, and nothing made when it is refused.
 */
describe('a tender file validated into a worksite, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const drafts = new DaoImportRepository(h.prisma);
  /** The store: what it was asked to delete, and whether it refuses. */
  const store = { refuses: false, deleted: [] as string[] };
  const blobs: BlobStore = {
    available: true,
    put: async () => undefined,
    get: async () => null,
    signedUrl: async () => '',
    delete: async (key) => {
      if (store.refuses) {
        throw new Error('store unavailable');
      }
      store.deleted.push(key);
    },
  };

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [DaoImportController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: DAO_IMPORT_PORT, useValue: drafts },
        { provide: BLOB_STORE, useValue: blobs },
        { provide: FILE_STORE, useValue: new FileStoreService(blobs, new FileRepository(h.prisma), { getOrThrow: () => ({ urlTtlSeconds: 600, quotaBytes: LIMIT }) } as unknown as ConfigService) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ValidateDaoImportHandler,
        DeleteDaoImportHandler,
        GetDaoImportHandler,
        PutDaoProposalHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // As main.ts: the body's rules are the DTO's.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  const token = (organizationId: string, userId: string, role: UserRole) =>
    jwt.signAsync({ sub: userId, org: organizationId, role, email: `${userId}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });

  /** A company: its administrator, someone on one worksite only, and someone who makes worksites without budget:read. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const profile = (permissions: Permission[]) => h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
    const oneSite = accounts[1]!.id;
    await h.base.userAccess.deleteMany({ where: { userId: oneSite } });
    const onOne = await profile([Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE, Permission.CONTRACT_MANAGE, Permission.BUDGET_READ]);
    await h.base.userAccess.create({ data: { organizationId, userId: oneSite, profileId: onOne.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: worksite.id }] } } });
    const maker = accounts[2]!.id;
    await h.base.userAccess.deleteMany({ where: { userId: maker } });
    const makes = await profile([Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE, Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE]);
    await h.base.userAccess.create({ data: { organizationId, userId: maker, profileId: makes.id, allWorksites: true } });
    h.access.changed();
    return {
      organizationId,
      adminId: accounts[0]!.id,
      takenCode: worksite.code,
      admin: await token(organizationId, accounts[0]!.id, UserRole.ADMIN),
      oneSite: await token(organizationId, oneSite, UserRole.WORKER),
      oneSiteId: oneSite,
      maker: await token(organizationId, maker, UserRole.WORKER),
    };
  }

  /** A draft read to its end: a PDF, a Word document and an Excel, one chapter, two lines — priced, or not. */
  async function aReadDraft(organizationId: string, createdById: string | null, priced = true) {
    const id = randomUUID();
    await h.base.daoImport.create({ data: { id, organizationId, createdById, createdByName: 'Test 0', status: 'ready', claimedAt: new Date() } });
    const file = async (kind: string, contentType: string, size: number) => {
      const fileId = randomUUID();
      await h.base.daoImportFile.create({
        data: { id: fileId, daoImportId: id, organizationId, storageKey: `org/${organizationId}/dao/${id}/${fileId}.${kind}`, kind, contentType, size, originalName: `cps.${kind}`, pages: kind === 'xlsx' ? null : 20 },
      });
      return fileId;
    };
    const pdf = await file('pdf', 'application/pdf', 1_000);
    const docx = await file('docx', DOCX_CONTENT_TYPE, 2_000);
    const xlsx = await file('xlsx', XLSX, 3_000);
    const proposal = {
      lots: [],
      facts: {
        label: { value: 'Réfection de la RN7', source: { fileId: pdf, page: 1 } },
        durationDays: { value: 240, source: { fileId: docx, page: 4 } },
        tenderNumber: { value: 'AO-12-2026', source: { fileId: xlsx, page: null } },
      },
      amountExclTax: priced ? { value: 50_000_000, source: { fileId: pdf, page: 7 } } : null,
      sections: [{ number: '1', label: 'Terrassements', source: null }],
      items: [
        { section: '1', number: '1.1', label: 'Déblai', unit: 'm3', contractQuantity: 100, unitPrice: priced ? 12_500 : null, source: null },
        { section: '1', number: '1.2', label: 'Remblai', unit: 'm3', contractQuantity: 50, unitPrice: priced ? 9_000 : null, source: null },
      ],
      printedTotals: { exclTax: null, vat: null, inclTax: null },
    };
    await h.base.daoImport.update({ where: { id }, data: { proposal, itemCount: 2 } });
    return { id, pdf, docx, xlsx };
  }

  const validate = (bearer: string, id: string, body: object) =>
    app.inject({ method: 'POST', url: `/dao-imports/${id}/validate`, payload: body, headers: { authorization: `Bearer ${bearer}` } });
  const aBody = (over: object = {}) => ({ requestId: randomUUID(), version: 1, worksiteName: 'RN7 — section nord', worksiteCode: `AO-${randomUUID().slice(0, 6)}`, ...over });

  describe('deleting a draft', () => {
    const remove = (bearer: string, id: string) => app.inject({ method: 'DELETE', url: `/dao-imports/${id}`, headers: { authorization: `Bearer ${bearer}` } });
    const keysOf = async (id: string) => (await h.base.daoImportFile.findMany({ where: { daoImportId: id } })).map(({ storageKey }) => storageKey).sort();
    const codeOf = (reply: { json: () => { errors: { code: string }[] } }) => reply.json().errors[0]!.code;
    const seen = (organizationId: string, id: string) => h.as(organizationId, () => drafts.find(id, null));
    const space = (organizationId: string) => h.as(organizationId, () => new FileRepository(h.prisma).spaceUsed());
    const purge = new DaoUploadPurge(new PrismaDaoImportQueue(h.base as never), blobs);

    it('takes its files, its row and its place — 404 the second time; a failed one too', async () => {
      const a = await aCompany();
      const d = await aReadDraft(a.organizationId, a.adminId);
      const keys = await keysOf(d.id);
      expect(await space(a.organizationId)).toEqual({ files: 0, drafts: 6_000 });
      expect((await remove(a.admin, d.id)).statusCode).toBe(204);
      expect(keys).toHaveLength(3);
      expect(store.deleted.filter((key) => key.includes(d.id)).sort()).toEqual(keys);
      expect(await h.base.daoImport.count({ where: { id: d.id } })).toBe(0);
      expect(await space(a.organizationId)).toEqual({ files: 0, drafts: 0 });
      expect((await remove(a.admin, d.id)).statusCode).toBe(404);

      const failed = await aReadDraft(a.organizationId, a.adminId);
      await h.base.daoImport.update({ where: { id: failed.id }, data: { status: 'failed', failure: 'daoImport.failures.providerError' } });
      expect((await remove(a.admin, failed.id)).statusCode).toBe(204);
    });

    it('refuses one being read and one validated — nothing deleted, the worksite keeps its files', async () => {
      const a = await aCompany();
      const read = await aReadDraft(a.organizationId, a.adminId);
      await h.base.daoImport.update({ where: { id: read.id }, data: { status: 'reading' } });
      const refused = await remove(a.admin, read.id);
      expect([refused.statusCode, codeOf(refused)]).toEqual([409, 'daoImport.errors.notReady']);
      const done = await aReadDraft(a.organizationId, a.adminId);
      const { worksiteId } = (await validate(a.admin, done.id, aBody())).json() as { worksiteId: string };
      const late = await remove(a.admin, done.id);
      expect([late.statusCode, codeOf(late)]).toEqual([409, 'daoImport.errors.alreadyValidated']);
      expect(store.deleted.filter((key) => key.includes(read.id) || key.includes(done.id))).toEqual([]);
      expect(await h.base.storedFile.count({ where: { worksiteId } })).toBe(3);
      await h.base.daoImport.delete({ where: { id: read.id } });
    });

    it('is for whoever may send one, on the drafts they see: another company’s is 404, one worksite only is 403', async () => {
      const [a, b] = [await aCompany(), await aCompany()];
      const d = await aReadDraft(a.organizationId, a.adminId);
      expect((await remove(b.admin, d.id)).statusCode).toBe(404);
      expect((await remove(a.oneSite, d.id)).statusCode).toBe(403);
      expect((await remove(a.admin, randomUUID())).statusCode).toBe(404);
      expect(await seen(a.organizationId, d.id)).not.toBeNull();
      expect((await remove(a.maker, d.id)).statusCode).toBe(204);
    });

    it('is for whoever sees every draft — a colleague’s too; anyone else is told the same of any id, their own included', async () => {
      const a = await aCompany();
      const colleagues = await aReadDraft(a.organizationId, a.adminId);
      const own = await aReadDraft(a.organizationId, a.oneSiteId);
      const read = (bearer: string, id: string) => app.inject({ method: 'GET', url: `/dao-imports/${id}`, headers: { authorization: `Bearer ${bearer}` } });
      expect([(await read(a.oneSite, colleagues.id)).statusCode, (await read(a.oneSite, own.id)).statusCode]).toEqual([404, 200]);
      const told = [await remove(a.oneSite, colleagues.id), await remove(a.oneSite, own.id), await remove(a.oneSite, randomUUID())];
      expect(told.map(({ statusCode }) => statusCode)).toEqual([403, 403, 403]);
      expect(new Set(told.map((reply) => (reply.json() as { message: string }).message)).size).toBe(1);
      // Both still there; who sees them both deletes them both.
      for (const { id } of [colleagues, own]) {
        expect((await read(a.maker, id)).statusCode).toBe(200);
        expect((await remove(a.maker, id)).statusCode).toBe(204);
      }
    });

    it('is done when the store refuses: seen by no one, never validated nor sent again, and the night’s purge takes the rest', async () => {
      const a = await aCompany();
      const d = await aReadDraft(a.organizationId, a.adminId);
      const keys = await keysOf(d.id);
      store.refuses = true;
      try {
        expect((await remove(a.admin, d.id)).statusCode).toBe(204);
      } finally {
        store.refuses = false;
      }
      expect(await seen(a.organizationId, d.id)).toBeNull();
      expect(await h.as(a.organizationId, () => drafts.list(null))).toEqual([]);
      expect((await validate(a.admin, d.id, aBody())).statusCode).toBe(404);
      expect((await remove(a.admin, d.id)).statusCode).toBe(404);
      // Its files are still there, and still count.
      expect(await space(a.organizationId)).toEqual({ files: 0, drafts: 6_000 });
      expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ status: 'uploading', proposal: null });

      // An upload still within its time neither opens it nor adds to it.
      expect(await h.as(a.organizationId, () => drafts.open(d.id))).toBe(false);
      const fileId = randomUUID();
      const late = { id: fileId, storageKey: `org/${a.organizationId}/dao/${d.id}/${fileId}.pdf`, kind: 'pdf' as const, contentType: 'application/pdf', size: 1, originalName: 'x.pdf', pages: null, truncated: false };
      await expect(h.as(a.organizationId, () => drafts.addFile(d.id, late))).rejects.toThrow();
      expect(await keysOf(d.id)).toEqual(keys);

      await h.base.daoImport.update({ where: { id: d.id }, data: { createdAt: new Date(Date.now() - ABANDONED_AFTER_MS - 60_000) } });
      await purge.run();
      expect(store.deleted.filter((key) => key.includes(d.id)).sort()).toEqual(keys);
      expect(await h.base.daoImport.count({ where: { id: d.id } })).toBe(0);
      expect(await space(a.organizationId)).toEqual({ files: 0, drafts: 0 });
    });

    const row = (id: string) => Prisma.sql`SELECT "id" FROM "public"."dao_imports" WHERE "id" = ${id}::uuid FOR UPDATE`;

    it('lets one only through with a validation at the same time: never a worksite without its files', async () => {
      const a = await aCompany();
      const validated = await aReadDraft(a.organizationId, a.adminId);
      const [made, refused] = await inTurn(h.base, row(validated.id), () => validate(a.admin, validated.id, aBody()), () => remove(a.admin, validated.id));
      expect([made.statusCode, refused.statusCode, codeOf(refused)]).toEqual([200, 409, 'daoImport.errors.alreadyValidated']);
      expect(store.deleted.filter((key) => key.includes(validated.id))).toEqual([]);
      expect(await h.base.storedFile.count({ where: { worksiteId: (made.json() as { worksiteId: string }).worksiteId } })).toBe(3);

      const deleted = await aReadDraft(a.organizationId, a.adminId);
      const worksites = await h.base.worksite.count({ where: { organizationId: a.organizationId } });
      const [gone, late] = await inTurn(h.base, row(deleted.id), () => remove(a.admin, deleted.id), () => validate(a.admin, deleted.id, aBody()));
      expect([gone.statusCode, late.statusCode]).toEqual([204, 404]);
      expect(await h.base.worksite.count({ where: { organizationId: a.organizationId } })).toBe(worksites);
      expect(await h.base.daoImport.count({ where: { id: deleted.id } })).toBe(0);
    });
  });

  it('says where the company’s files will stand once validated — read, then corrected — its other drafts left out', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const d = await aReadDraft(a.organizationId, a.adminId);
    const read = async (id = d.id) => (await app.inject({ method: 'GET', url: `/dao-imports/${id}`, headers: { authorization: `Bearer ${a.maker}` } })).json() as IDaoImport;
    const aFile = async (c: { organizationId: string; adminId: string; takenCode: string }, size: number) => {
      const site = await h.base.worksite.findFirstOrThrow({ where: { organizationId: c.organizationId, code: c.takenCode } });
      return h.base.storedFile.create({ data: { organizationId: c.organizationId, worksiteId: site.id, kind: 'site_photo', storageKey: `k/${randomUUID()}`, contentType: 'image/jpeg', size, originalName: 'f.jpg', uploadedById: c.adminId } });
    };
    // Another company's files, and another draft of this one: not this one's.
    await aFile(b, LIMIT);
    const other = await aReadDraft(a.organizationId, a.adminId);
    await h.base.daoImportFile.updateMany({ where: { daoImportId: other.id, kind: 'pdf' }, data: { size: DAO_IMPORT_LIMITS.documentBytes } });
    expect((await read()).storageAfter).toBe('ok');

    // Low only with the 6 000 bytes of its own.
    const file = await aFile(a, LIMIT * 0.8 - 6_000);
    expect((await read()).storageAfter).toBe('low');
    await h.base.storedFile.update({ where: { id: file.id }, data: { size: LIMIT * 0.8 - 6_001 } });
    expect([(await read()).storageAfter, (await read(other.id)).storageAfter]).toEqual(['ok', 'full']);
    await h.base.storedFile.update({ where: { id: file.id }, data: { size: LIMIT * 0.9 } });
    const full = await read();
    expect(full.storageAfter).toBe('full');
    expect(JSON.stringify(full)).not.toContain(String(LIMIT));

    const { facts, amountExclTax, sections, items } = (await h.as(a.organizationId, () => drafts.find(d.id, null)))!.proposal as IDaoProposal;
    const put = await app.inject({ method: 'PUT', url: `/dao-imports/${d.id}/proposal`, payload: { version: full.version, facts, amountExclTax, sections, items }, headers: { authorization: `Bearer ${a.admin}` } });
    expect([put.statusCode, (put.json() as IDaoImport).storageAfter]).toEqual([200, 'full']);

    // Never refused for it; once validated, nothing more to say.
    expect((await validate(a.admin, d.id, aBody({ version: full.version! + 1 }))).statusCode).toBe(200);
    expect((await read()).storageAfter).toBeNull();
    await h.base.daoImport.update({ where: { id: other.id }, data: { status: 'reading' } });
    expect((await read(other.id)).storageAfter).toBeNull();
    await h.base.daoImport.delete({ where: { id: other.id } });
  });

  it('makes the worksite, attaches the files under the same keys, writes the sheet, its sources and the schedule, and marks the draft', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    const body = aBody();
    const quotaBefore = await h.as(a.organizationId, () => new FileRepository(h.prisma).spaceUsed());

    const made = await validate(a.admin, d.id, body);
    expect(made.statusCode).toBe(200);
    const { worksiteId } = made.json() as { worksiteId: string };

    expect(await h.base.worksite.findUniqueOrThrow({ where: { id: worksiteId } })).toMatchObject({ organizationId: a.organizationId, code: body.worksiteCode, name: body.worksiteName });
    const files = await h.base.storedFile.findMany({ where: { worksiteId }, orderBy: { size: 'asc' } });
    const kept = await h.base.daoImportFile.findMany({ where: { daoImportId: d.id }, orderBy: { size: 'asc' } });
    expect(files.map(({ kind, storageKey, size }) => ({ kind, storageKey, size }))).toEqual(kept.map(({ storageKey, size }) => ({ kind: 'dao_document', storageKey, size })));

    const sheet = await h.as(a.organizationId, () => new WorksiteContractRepository(h.prisma).facts(worksiteId));
    expect(sheet).toMatchObject({ label: 'Réfection de la RN7', durationDays: 240, tenderNumber: 'AO-12-2026' });
    const fileOf = (draftFile: string) => files.find((file) => file.storageKey === kept.find((one) => one.id === draftFile)!.storageKey)!.id;
    // A PDF's page, a Word document's part; the Excel's value without a source.
    expect(sheet!.sources).toEqual({ label: { fileId: fileOf(d.pdf), page: 1, unit: 'page' }, durationDays: { fileId: fileOf(d.docx), page: 4, unit: 'part' } });
    const amounts = await h.as(a.organizationId, () => new WorksiteContractRepository(h.prisma).amounts(worksiteId));
    expect(amounts).toMatchObject({ amountExclTax: 50_000_000, source: { fileId: fileOf(d.pdf), page: 7, unit: 'page' } });

    const items = await h.base.contractItem.findMany({ where: { worksiteId }, orderBy: { position: 'asc' }, include: { section: true } });
    expect(items.map(({ number, unitPrice, contractQuantity, section }) => ({ number, unitPrice: Number(unitPrice), contractQuantity: Number(contractQuantity), section: section?.label }))).toEqual([
      { number: '1.1', unitPrice: 12_500, contractQuantity: 100, section: 'Terrassements' },
      { number: '1.2', unitPrice: 9_000, contractQuantity: 50, section: 'Terrassements' },
    ]);
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ worksiteId, validatedById: a.adminId, validateRequestId: body.requestId });

    // The bytes moved from the draft to the files: never twice, never out of the quota.
    expect([quotaBefore, await h.as(a.organizationId, () => new FileRepository(h.prisma).spaceUsed())]).toEqual([{ files: 0, drafts: 6_000 }, { files: 6_000, drafts: 0 }]);
  });

  it('answers the same worksite to the same key and body, refuses the key with another body, and another key on a validated draft', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    const body = aBody();
    const first = (await validate(a.admin, d.id, body)).json() as { worksiteId: string };
    const again = await validate(a.admin, d.id, body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first);
    expect(await h.base.worksite.count({ where: { organizationId: a.organizationId, code: body.worksiteCode } })).toBe(1);
    expect(await h.base.contractItem.count({ where: { worksiteId: first.worksiteId } })).toBe(2);

    const otherBody = await validate(a.admin, d.id, { ...body, worksiteName: 'Autre nom' });
    expect(otherBody.statusCode).toBe(409);
    expect(otherBody.json().errors).toEqual([expect.objectContaining({ field: 'requestId', code: 'daoImport.errors.requestIdTaken' })]);
    const otherKey = await validate(a.admin, d.id, { ...body, requestId: randomUUID() });
    expect(otherKey.statusCode).toBe(409);
    expect(otherKey.json().errors).toEqual([expect.objectContaining({ field: 'id', code: 'daoImport.errors.alreadyValidated' })]);
  });

  it('takes a name of 200 as shared counts them — an emoji one — and refuses 201, making nothing', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    // 400 code units, 200 counted: what fitPlainText leaves a screen to send.
    const name = `R${'\u{1F680}'.repeat(199)}`;
    expect(plainTextLength(name)).toBe(200);
    expect(fitPlainText(`${name}${name}`, 200)).toBe(name);
    const tooLong = await validate(a.admin, d.id, aBody({ worksiteName: `${name}\u{1F680}` }));
    expect(tooLong.statusCode).toBe(400);
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ worksiteId: null });
    const made = await validate(a.admin, d.id, aBody({ worksiteName: name }));
    expect(made.statusCode).toBe(200);
    expect(await h.base.worksite.findUniqueOrThrow({ where: { id: (made.json() as { worksiteId: string }).worksiteId } })).toMatchObject({ name });
  });

  it('undoes everything when the amount is not written: no worksite, no file, no sheet, the draft as it was', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    const files = await h.base.storedFile.count({ where: { organizationId: a.organizationId } });
    const worksites = await h.base.worksite.count({ where: { organizationId: a.organizationId } });
    amountGoesStale.on = true;
    try {
      expect((await validate(a.admin, d.id, aBody())).statusCode).toBe(500);
    } finally {
      amountGoesStale.on = false;
    }
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ worksiteId: null, validateRequestId: null });
    expect(await h.base.worksite.count({ where: { organizationId: a.organizationId } })).toBe(worksites);
    expect(await h.base.storedFile.count({ where: { organizationId: a.organizationId } })).toBe(files);
    expect(await h.base.worksiteContract.count({ where: { organizationId: a.organizationId } })).toBe(0);
  });

  it('keeps a key to its company: another company uses the same, the same company never twice', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const requestId = randomUUID();
    const [inA, alsoInA, inB] = [await aReadDraft(a.organizationId, a.adminId), await aReadDraft(a.organizationId, a.adminId), await aReadDraft(b.organizationId, b.adminId)];
    expect((await validate(a.admin, inA.id, aBody({ requestId }))).statusCode).toBe(200);
    expect((await validate(b.admin, inB.id, aBody({ requestId }))).statusCode).toBe(200);
    const twice = await validate(a.admin, alsoInA.id, aBody({ requestId }));
    expect(twice.statusCode).toBe(409);
    expect(twice.json().errors).toEqual([expect.objectContaining({ code: 'daoImport.errors.requestIdTaken' })]);
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: alsoInA.id } })).toMatchObject({ worksiteId: null });
  });

  it('makes nothing when the code is taken: no worksite, no file, no sheet, the draft as it was', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    const files = await h.base.storedFile.count({ where: { organizationId: a.organizationId } });
    const refused = await validate(a.admin, d.id, aBody({ worksiteCode: a.takenCode, worksiteName: 'Jamais fait' }));
    expect(refused.statusCode).toBe(409);
    expect(refused.json().errors).toEqual([expect.objectContaining({ field: 'worksiteCode', code: 'form.errors.worksiteCodeTaken' })]);
    expect(await h.base.worksite.count({ where: { organizationId: a.organizationId, name: 'Jamais fait' } })).toBe(0);
    expect(await h.base.storedFile.count({ where: { organizationId: a.organizationId } })).toBe(files);
    expect(await h.base.worksiteContract.count({ where: { organizationId: a.organizationId } })).toBe(0);
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ worksiteId: null, validatedAt: null, validateRequestId: null });
  });

  it('answers 404 to another company, 403 to someone on one worksite, 403 pricesNeedBudget without budget:read — and lets them validate a draft without prices', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const d = await aReadDraft(a.organizationId, null);
    expect((await validate(b.admin, d.id, aBody())).statusCode).toBe(404);
    expect((await validate(a.oneSite, d.id, aBody())).statusCode).toBe(403);
    const unseen = await validate(a.maker, d.id, aBody());
    expect(unseen.statusCode).toBe(403);
    expect(unseen.json().errors).toEqual([expect.objectContaining({ field: 'proposal', code: 'daoImport.errors.pricesNeedBudget' })]);
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ worksiteId: null });

    const unpriced = await aReadDraft(a.organizationId, null, false);
    expect((await validate(a.maker, unpriced.id, aBody())).statusCode).toBe(200);
  });

  it('refuses a draft not ready, one changed meanwhile, and a line number twice — validated first', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    expect((await validate(a.admin, d.id, aBody({ version: 2 }))).json().errors).toEqual([expect.objectContaining({ field: 'version', code: 'form.errors.stale' })]);

    const twice = await aReadDraft(a.organizationId, a.adminId);
    const row = await h.base.daoImport.findUniqueOrThrow({ where: { id: twice.id } });
    const proposal = row.proposal as { items: { number: string }[] };
    proposal.items[1]!.number = '1.1';
    await h.base.daoImport.update({ where: { id: twice.id }, data: { proposal: proposal as object } });
    const doubled = await validate(a.admin, twice.id, aBody());
    expect(doubled.statusCode).toBe(409);
    expect(doubled.json().errors).toEqual([expect.objectContaining({ field: 'items', code: 'daoImport.errors.duplicateNumber', params: { indexes: [[0, 1]] } })]);

    await h.base.daoImport.update({ where: { id: d.id }, data: { status: 'reading' } });
    expect((await validate(a.admin, d.id, aBody())).json().errors).toEqual([expect.objectContaining({ code: 'daoImport.errors.notReady' })]);
  });

  it('makes one worksite of two validations at once: the second waits, then reads the first', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    const answers = await Promise.all([validate(a.admin, d.id, aBody()), validate(a.admin, d.id, aBody())]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    expect(await h.base.storedFile.count({ where: { organizationId: a.organizationId, kind: 'dao_document' } })).toBe(3);
  });

  it('never lists a validated draft as abandoned, its keys kept', async () => {
    const a = await aCompany();
    const d = await aReadDraft(a.organizationId, a.adminId);
    expect((await validate(a.admin, d.id, aBody())).statusCode).toBe(200);
    await h.base.daoImport.update({ where: { id: d.id }, data: { createdAt: new Date('2026-01-01T00:00:00Z') } });
    const abandoned = await new PrismaDaoImportQueue(h.base as never).abandoned();
    expect(abandoned.map(({ id }) => id)).not.toContain(d.id);
  });

  it('lists the abandoned ones page by page, each once', async () => {
    const a = await aCompany();
    const mine: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const { id } = await aReadDraft(a.organizationId, a.adminId);
      await h.base.daoImport.update({ where: { id }, data: { status: 'uploading', proposal: Prisma.DbNull, itemCount: null, createdAt: new Date('2026-01-01T00:00:00Z') } });
      mine.push(id);
    }
    const queue = new PrismaDaoImportQueue(h.base as never);
    const met: string[] = [];
    for (let page = await queue.abandoned(undefined, 1); page.length > 0; page = await queue.abandoned(page[0]!.id, 1)) {
      expect(page).toHaveLength(1);
      expect(page[0]!.storageKeys).toHaveLength(3);
      met.push(page[0]!.id);
    }
    expect(met.filter((id) => mine.includes(id))).toEqual([...mine].sort());
    expect(new Set(met).size).toBe(met.length);
    await h.base.daoImport.deleteMany({ where: { id: { in: mine } } });
  });

  it('lets the demo be reset with a validated draft in it: the draft first, then its worksite', async () => {
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
    const d = await aReadDraft(DEMO_ORGANIZATION_ID, null);
    const row = await h.base.daoImport.findUniqueOrThrow({ where: { id: d.id }, include: { files: true } });
    const made = await h.as(DEMO_ORGANIZATION_ID, () =>
      drafts.validate({
        id: d.id,
        createdById: null,
        organizationId: DEMO_ORGANIZATION_ID,
        userId: randomUUID(),
        requestId: randomUUID(),
        digest: '0'.repeat(64),
        version: 1,
        worksite: { code: `DEMO-${randomUUID().slice(0, 6)}`, name: 'Démo', clientId: null },
        plan: validationPlan(row.proposal as never, row.files as never, 'Démo'),
      }),
    );
    expect(made).toHaveProperty('worksiteId');

    await reset(h.base);

    expect(await h.base.daoImport.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
    expect(await h.base.worksite.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
  });
});
