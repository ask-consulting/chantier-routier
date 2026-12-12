import { wordDocument } from '../../src/app/dao/domain/cfb-fixtures';
import { randomUUID } from 'node:crypto';
import { connect, type AddressInfo, type Socket } from 'node:net';
import multipart from '@fastify/multipart';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DAO_IMPORT_ERRORS, DOC_CONTENT_TYPE, DOCX_CONTENT_TYPE, Permission, UserRole, type IDaoImport, type IDaoImportSummary, type IDaoResume } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { strToU8, zipSync } from 'fflate';
import { DaoUploadGate } from '../../src/app/dao/application/dao-upload.gate';
import { ContractImportGate } from '../../src/app/contract/application/contract-import.gate';
import { GetDaoImportHandler, ListDaoImportsHandler, ReadDaoImportAgainHandler, UploadDaoImportHandler } from '../../src/app/dao/application/dao-import.handlers';
import { PutDaoProposalHandler } from '../../src/app/dao/application/dao-proposal.handlers';
import { DAO_IMPORT_PORT } from '../../src/app/dao/domain/dao-import.port';
import { DaoImportRepository } from '../../src/app/dao/infrastructure/dao-import.repository';
import { DaoImportController } from '../../src/app/dao/presentation/dao-import.controller';
import { BLOB_STORE, FILE_STORE, type BlobStore } from '../../src/app/files/domain/file.ports';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { ExportDaoImportHandler } from '../../src/app/dao/application/dao-export.handlers';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-dao-imports-spec-7c1e';
const ISSUER = 'chantia-identity';
const UPLOAD_MAX_MS = 1_500;
const BOUNDARY = '----chantia-dao';

/** A multipart body of PDFs made up: no real tender. */
function pdfs(names: string[]) {
  const boundary = '----chantia-dao';
  const chunks = names.flatMap((name) => [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.7 made up\r\n`),
  ]);
  return { payload: Buffer.concat([...chunks, Buffer.from(`--${boundary}--\r\n`)]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/**
 * The drafts of a tender file (docs/29, PR 2) through HTTP, with the real
 * guards, the tenant filter and Postgres: a draft stays its company's, and
 * its author's for whoever cannot see them all.
 */
describe('the drafts of a tender file, kept apart by company, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const blobs = new Map<string, number>();
  const store: BlobStore = {
    available: true,
    put: async (key, bytes) => void blobs.set(key, bytes.length),
    delete: async (key) => void blobs.delete(key),
    signedUrl: async () => '',
    get: async () => null,
  };

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER }, storage: { quotaBytes: 1024 * 1024 * 1024 } })],
        }),
        JwtModule.register({}),
      ],
      controllers: [DaoImportController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: DAO_IMPORT_PORT, useValue: new DaoImportRepository(h.prisma) },
        { provide: BLOB_STORE, useValue: store },
        { provide: FILE_STORE, useValue: { spaceUsed: async () => ({ files: 0, drafts: 0 }), levelWith: async () => 'ok' } },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        UploadDaoImportHandler,
        // A short wait without bytes, for the upload sent drop by drop.
        { provide: DaoUploadGate, useValue: new DaoUploadGate({ idleMs: UPLOAD_MAX_MS, minBytes: 1, maxMs: 60_000 }) },
        ListDaoImportsHandler,
        GetDaoImportHandler,
        ExportDaoImportHandler,
        ReadDaoImportAgainHandler,
        PutDaoProposalHandler,
        { provide: ContractImportGate, useValue: new ContractImportGate() },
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
    app.useGlobalPipes(validationPipe());
    await app.register(multipart as never);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  const token = (organizationId: string, userId: string, role: UserRole) =>
    jwt.signAsync({ sub: userId, org: organizationId, role, email: `${userId}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });

  /** A company: its administrator, and a manager of the schedule on one worksite only. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const profile = await h.base.accessProfile.create({
      data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE, Permission.CONTRACT_MANAGE] },
    });
    const oneSite = accounts[1]!.id;
    await h.base.userAccess.deleteMany({ where: { userId: oneSite } });
    await h.base.userAccess.create({ data: { organizationId, userId: oneSite, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: worksite.id }] } } });
    // The schedule on every worksite, without budget:read: every draft, none of its amounts.
    const noBudget = accounts[2]!.id;
    const everywhere = await h.base.accessProfile.create({
      data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE] },
    });
    await h.base.userAccess.deleteMany({ where: { userId: noBudget } });
    await h.base.userAccess.create({ data: { organizationId, userId: noBudget, profileId: everywhere.id, allWorksites: true } });
    // May make a worksite, on every one, without budget:read: corrects a proposal, never its amounts.
    const maker = accounts[3];
    const makes = await h.base.accessProfile.create({
      data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE, Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE] },
    });
    await h.base.userAccess.deleteMany({ where: { userId: maker!.id } });
    await h.base.userAccess.create({ data: { organizationId, userId: maker!.id, profileId: makes.id, allWorksites: true } });
    h.access.changed();
    return {
      organizationId,
      maker: await token(organizationId, maker!.id, UserRole.WORKER),
      admin: await token(organizationId, accounts[0]!.id, UserRole.ADMIN),
      oneSite: await token(organizationId, oneSite, UserRole.WORKER),
      noBudget: await token(organizationId, noBudget, UserRole.WORKER),
    };
  }

  const call = (bearer: string, method: 'GET' | 'POST', url: string, body?: ReturnType<typeof pdfs>) =>
    app.inject({ method, url, ...(body ?? {}), headers: { ...(body?.headers ?? {}), authorization: `Bearer ${bearer}` } });

  it('keeps a draft in its company, its bytes under that company’s keys', async () => {
    const a = await aCompany();
    const sent = await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf', 'ccap.pdf']));
    expect(sent.statusCode).toBe(201);
    const draft = sent.json() as IDaoImport;
    expect(draft).toMatchObject({ status: 'reading', proposal: null });
    const row = await h.base.daoImport.findUniqueOrThrow({ where: { id: draft.id }, include: { files: true } });
    expect(row.organizationId).toBe(a.organizationId);
    expect(row.files.map(({ organizationId, storageKey }) => ({ organizationId, storageKey }))).toEqual(
      draft.files.map((file) => ({ organizationId: a.organizationId, storageKey: `org/${a.organizationId}/dao/${draft.id}/${file.id}.${file.kind}` })),
    );
    expect(row.files.every(({ storageKey }) => blobs.has(storageKey))).toBe(true);
  });

  it('answers 404 to another company on the draft, and lists none of it', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const draft = (await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    expect((await call(b.admin, 'GET', `/dao-imports/${draft.id}`)).statusCode).toBe(404);
    const listed = (await call(b.admin, 'GET', '/dao-imports')).json() as IDaoImportSummary[];
    expect(listed.map(({ id }) => id)).not.toContain(draft.id);
    expect((await call(a.admin, 'GET', `/dao-imports/${draft.id}`)).statusCode).toBe(200);
  });

  it('keeps a Word document sent alone, as written in the database: the CPS and the rules come as .docx', async () => {
    const a = await aCompany();
    const boundary = '----chantia-dao';
    const word = Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') }));
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="cps.docx"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      word,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const sent = await call(a.admin, 'POST', '/dao-imports', { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    expect(sent.statusCode).toBe(201);
    const row = await h.base.daoImportFile.findFirstOrThrow({ where: { organizationId: a.organizationId } });
    expect(row).toMatchObject({ kind: 'docx', contentType: DOCX_CONTENT_TYPE, size: word.length, pages: null });
  });

  it('keeps a Word 97-2003 document sent alone, as written in the database: its kind, its type, its key', async () => {
    const a = await aCompany();
    const boundary = '----chantia-dao';
    const word = wordDocument();
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="cps.doc"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      word,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const sent = await call(a.admin, 'POST', '/dao-imports', { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    expect(sent.statusCode).toBe(201);
    const row = await h.base.daoImportFile.findFirstOrThrow({ where: { organizationId: a.organizationId } });
    expect(row).toMatchObject({ kind: 'doc', contentType: DOC_CONTENT_TYPE, size: word.length, pages: null });
    expect(row.storageKey).toBe(`org/${a.organizationId}/dao/${row.daoImportId}/${row.id}.doc`);
  });

  it('refuses a spreadsheet sent alone, straight to the API: a PDF at least', async () => {
    const a = await aCompany();
    const boundary = '----chantia-dao';
    const zip = Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>') }));
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="bordereau.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      zip,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const sent = await call(a.admin, 'POST', '/dao-imports', { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    expect(sent.statusCode).toBe(400);
    expect((sent.json() as { errors: { field: string; code: string }[] }).errors).toEqual([expect.objectContaining({ field: 'files', code: 'daoImport.errors.noFile' })]);
    // The row goes once its bytes went.
    await vi.waitFor(async () => expect(await h.base.daoImport.count({ where: { organizationId: a.organizationId } })).toBe(0));
    expect([...blobs.keys()].some((key) => key.startsWith(`org/${a.organizationId}/`))).toBe(false);
  });

  it('refuses a manager of one worksite the upload, shows them none of the others’ drafts — a 404, never a 403', async () => {
    const a = await aCompany();
    const draft = (await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    expect((await call(a.oneSite, 'POST', '/dao-imports', pdfs(['avis.pdf']))).statusCode).toBe(403);
    const listed = await call(a.oneSite, 'GET', '/dao-imports');
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual([]);
    expect((await call(a.oneSite, 'GET', `/dao-imports/${draft.id}`)).statusCode).toBe(404);
  });

  it('shows a ready draft’s amounts under budget:read on every worksite only — never in the list', async () => {
    const a = await aCompany();
    const draft = (await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    const proposal = {
      lots: [],
      facts: {},
      amountExclTax: { value: 79_767_500, source: null },
      sections: [],
      items: [{ section: null, number: '1', label: 'Déblai', unit: 'm³', contractQuantity: 2, unitPrice: 12_345, source: null }],
      printedTotals: { exclTax: { value: 79_767_500, source: null }, vat: null, inclTax: null },
    };
    await h.base.daoImport.update({ where: { id: draft.id }, data: { status: 'ready', proposal, itemCount: 1 } });

    expect(((await call(a.admin, 'GET', `/dao-imports/${draft.id}`)).json() as IDaoImport).proposal).toEqual(proposal);
    const hidden = await call(a.noBudget, 'GET', `/dao-imports/${draft.id}`);
    expect(hidden.statusCode).toBe(200);
    const seen = (hidden.json() as IDaoImport).proposal!;
    expect(seen).not.toHaveProperty('amountExclTax');
    expect(seen).not.toHaveProperty('printedTotals');
    expect(seen.items[0]).not.toHaveProperty('unitPrice');
    expect(saidIn(hidden.body)).not.toContain('12345');
    expect(saidIn(hidden.body)).not.toContain('79767500');

    const listed = (await call(a.noBudget, 'GET', '/dao-imports')).json() as IDaoImportSummary[];
    expect(listed.find(({ id }) => id === draft.id)).toMatchObject({ status: 'ready', itemCount: 1 });
    expect(listed[0]).not.toHaveProperty('proposal');
  });

  /** A draft read to its end: one chapter, two lines, priced, its file's pages counted. */
  async function aReadDraft(bearer: string) {
    const draft = (await call(bearer, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    const fileId = draft.files[0]!.id;
    await h.base.daoImportFile.update({ where: { id: fileId }, data: { pages: 20 } });
    const proposal = {
      lots: ['Lot 1'],
      facts: { durationDays: { value: 240, source: { fileId, page: 4 } } },
      amountExclTax: { value: 50_000_000, source: null },
      sections: [{ number: '1', label: 'Terrassements', source: { fileId, page: 10 } }],
      items: [
        { section: '1', number: '1.1', label: 'Déblai', unit: 'm3', contractQuantity: 100, unitPrice: 12_500, source: { fileId, page: 10 } },
        { section: '1', number: '1.2', label: 'Remblai', unit: 'm3', contractQuantity: 50, unitPrice: 9_000, source: { fileId, page: 10 } },
      ],
      printedTotals: { exclTax: { value: 1_700_000, source: null }, vat: null, inclTax: null },
    };
    await h.base.daoImport.update({ where: { id: draft.id }, data: { status: 'ready', proposal, itemCount: 2 } });
    return { id: draft.id, fileId, proposal };
  }

  const put = (bearer: string, id: string, body: unknown) =>
    app.inject({ method: 'PUT', url: `/dao-imports/${id}/proposal`, payload: body as object, headers: { authorization: `Bearer ${bearer}` } });

  /** What a screen sends back: the proposal as read, its lots and totals left out. */
  const sentBack = ({ lots: _lots, printedTotals: _totals, ...rest }: Awaited<ReturnType<typeof aReadDraft>>['proposal'], version: number) => ({ version, ...rest });

  it('keeps a proposal corrected at the version read, raises it, and refuses a change made on the older one', async () => {
    const a = await aCompany();
    const { id, proposal } = await aReadDraft(a.admin);
    const body = sentBack(proposal, 1);
    body.items[1] = { ...body.items[1]!, label: 'Remblai compacté', contractQuantity: 0 };
    const kept = await put(a.admin, id, body);
    expect(kept.statusCode).toBe(200);
    expect(kept.json()).toMatchObject({ version: 2, proposal: { lots: ['Lot 1'], printedTotals: proposal.printedTotals } });
    expect((kept.json() as IDaoImport).proposal!.items[1]).toMatchObject({ label: 'Remblai compacté', contractQuantity: 0 });
    expect(await h.base.daoImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ version: 2, itemCount: 2 });

    const late = await put(a.admin, id, sentBack(proposal, 1));
    expect(late.statusCode).toBe(409);
    expect(late.json().errors).toEqual([expect.objectContaining({ field: 'version', code: 'form.errors.stale' })]);
    expect(((await call(a.admin, 'GET', `/dao-imports/${id}`)).json() as IDaoImport).proposal!.items[1]!.label).toBe('Remblai compacté');
  });

  it('keeps one of two corrections sent at once on the same version, and refuses the other', async () => {
    const a = await aCompany();
    const { id, proposal } = await aReadDraft(a.admin);
    const both = await Promise.all([put(a.admin, id, sentBack(proposal, 1)), put(a.admin, id, sentBack(proposal, 1))]);
    expect(both.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    expect((await h.base.daoImport.findUniqueOrThrow({ where: { id } })).version).toBe(2);
  });

  it('answers 404 to another company, 403 to a manager of one worksite, and changes nothing', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const { id, proposal } = await aReadDraft(a.admin);
    expect((await put(b.admin, id, sentBack(proposal, 1))).statusCode).toBe(404);
    expect((await put(a.oneSite, id, sentBack(proposal, 1))).statusCode).toBe(403);
    expect((await h.base.daoImport.findUniqueOrThrow({ where: { id } })).version).toBe(1);
  });

  it('refuses a line added or taken out, and a value the check refuses — named by its path', async () => {
    const a = await aCompany();
    const { id, proposal } = await aReadDraft(a.admin);
    const fewer = { ...sentBack(proposal, 1), items: proposal.items.slice(0, 1) };
    const changed = await put(a.admin, id, fewer);
    expect([changed.statusCode, changed.json().errors]).toEqual([400, [expect.objectContaining({ field: 'items', code: 'daoImport.errors.linesChanged' })]]);
    const noChapter = await put(a.admin, id, { ...sentBack(proposal, 1), sections: [] });
    expect([noChapter.statusCode, noChapter.json().errors]).toEqual([400, [expect.objectContaining({ field: 'sections', code: 'daoImport.errors.linesChanged' })]]);
    const wrong = sentBack(proposal, 1);
    wrong.items[0] = { ...wrong.items[0]!, contractQuantity: -1 };
    const refused = await put(a.admin, id, wrong);
    expect([refused.statusCode, refused.json().errors]).toEqual([400, [expect.objectContaining({ field: 'items.0.contractQuantity', code: 'form.errors.invalid' })]]);
    const elsewhere = sentBack(proposal, 1);
    elsewhere.items[0] = { ...elsewhere.items[0]!, source: { fileId: randomUUID(), page: 1 } };
    expect((await put(a.admin, id, elsewhere)).statusCode).toBe(400);
    expect((await h.base.daoImport.findUniqueOrThrow({ where: { id } })).version).toBe(1);
  });

  it('keeps the amounts read when the one correcting has no budget:read: the prices taken back by position', async () => {
    const a = await aCompany();
    const { id, proposal } = await aReadDraft(a.admin);
    const body = sentBack(proposal, 1);
    body.amountExclTax = { value: 1, source: null };
    body.items = body.items.map((item) => ({ ...item, unitPrice: 1, label: `${item.label} (lu)` }));
    const kept = await put(a.maker, id, body);
    expect(kept.statusCode).toBe(200);
    expect(saidIn(kept.body)).not.toContain('12500');
    const row = (await h.base.daoImport.findUniqueOrThrow({ where: { id } })).proposal as typeof proposal;
    expect(row.amountExclTax).toEqual(proposal.amountExclTax);
    expect(row.items.map(({ label, unitPrice }) => [label, unitPrice])).toEqual([['Déblai (lu)', 12_500], ['Remblai (lu)', 9_000]]);
  });

  it('refuses a correction on a draft still read, or one that made its worksite — validated said first', async () => {
    const a = await aCompany();
    const reading = (await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    const body = { version: 1, facts: {}, sections: [], items: [] };
    const notReady = await put(a.admin, reading.id, body);
    expect([notReady.statusCode, notReady.json().errors[0].code]).toEqual([409, 'daoImport.errors.notReady']);

    const { id, proposal } = await aReadDraft(a.admin);
    const worksite = await h.base.worksite.findFirstOrThrow({ where: { organizationId: a.organizationId } });
    const admin = await h.base.daoImport.findUniqueOrThrow({ where: { id } });
    await h.base.daoImport.update({ where: { id }, data: { worksiteId: worksite.id, validatedById: admin.createdById, validatedAt: new Date() } });
    // An older version too: validated is what it says.
    const validated = await put(a.admin, id, sentBack(proposal, 7));
    expect([validated.statusCode, validated.json().errors[0].code]).toEqual([409, 'daoImport.errors.alreadyValidated']);
  });

  it('exports a ready draft as read — 409 before, 404 out of reach, no price nor amount without budget:read, never kept by a cache', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const draft = (await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    const csv = `/dao-imports/${draft.id}/exports/bordereau.csv`;
    const json = `/dao-imports/${draft.id}/exports/resume.json`;
    for (const url of [csv, json]) {
      const early = await call(a.admin, 'GET', url);
      expect([early.statusCode, (early.json() as { errors: { code: string }[] }).errors[0]!.code]).toEqual([409, DAO_IMPORT_ERRORS.notReady]);
    }
    const proposal = {
      lots: [],
      facts: { label: { value: 'RN7', source: { fileId: draft.files[0]!.id, page: 2 } } },
      amountExclTax: { value: 79_767_500, source: null },
      sections: [],
      items: [{ section: null, number: '=1', label: 'Déblai', unit: 'm³', contractQuantity: 2.5, unitPrice: 12_345, source: null }],
      printedTotals: { exclTax: { value: 79_767_500, source: null }, vat: null, inclTax: null },
    };
    await h.base.daoImport.update({ where: { id: draft.id }, data: { status: 'ready', proposal, itemCount: 1 } });

    const full = await call(a.admin, 'GET', csv);
    expect(full.statusCode).toBe(200);
    expect(full.headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="bordereau-${draft.id}.csv"` });
    expect(full.body).toBe(`\uFEFFchapitre;numero;designation;unite;quantite;prix_unitaire;montant\r\n;'=1;Déblai;m³;2,5;12,345;30,863\r\n`);
    const resume = (await call(a.admin, 'GET', json)).json() as IDaoResume;
    expect(resume).toMatchObject({ withPrices: true, amountExclTax: { value: 79_767_500 }, facts: { label: { source: { fileName: 'avis.pdf', page: 2, unit: 'page' } } } });
    expect(JSON.stringify(resume)).not.toContain(`org/`);

    // The schedule on every worksite without budget:read: the lines, no price, no amount, no warning about money.
    const bare = await call(a.noBudget, 'GET', csv);
    expect(bare.body).toBe(`\uFEFFchapitre;numero;designation;unite;quantite\r\n;'=1;Déblai;m³;2,5\r\n`);
    const unpriced = await call(a.noBudget, 'GET', json);
    expect(unpriced.headers['cache-control']).toBe('no-store');
    expect(unpriced.json()).toMatchObject({ withPrices: false });
    expect(unpriced.json()).not.toHaveProperty('amountExclTax');
    expect(unpriced.json()).not.toHaveProperty('totals');
    expect(saidIn(unpriced.body)).not.toMatch(/79767500|12345|Mismatch|missingPrice/);

    // Another's draft without the right to all, another company's: as if none.
    for (const bearer of [a.oneSite, b.admin]) {
      for (const url of [csv, json]) {
        expect((await call(bearer, 'GET', url)).statusCode).toBe(404);
      }
    }
  });

  /**
   * An upload on a real socket, its body sent as told: a whole PDF, then the
   * start of another, then nothing — never its end.
   */
  async function halfSent(bearer: string): Promise<Socket> {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const socket = connect(port, '127.0.0.1');
    await new Promise((resolve) => socket.once('connect', resolve));
    socket.on('error', () => undefined);
    const part = (name: string) => `--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n`;
    socket.write(
      `POST /dao-imports HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${bearer}\r\n` +
        `Content-Type: multipart/form-data; boundary=${BOUNDARY}\r\nContent-Length: ${20 * 1024 * 1024}\r\n\r\n`,
    );
    socket.write(`${part('a.pdf')}%PDF-1.7 made up\r\n${part('b.pdf')}%PDF-1.7 `);
    socket.write(Buffer.alloc(256 * 1024, 0x20));
    return socket;
  }

  const keysOf = (organizationId: string) => [...blobs.keys()].filter((key) => key.startsWith(`org/${organizationId}/`));

  it('cut in the middle, keeps no byte and gives the company’s place back', async () => {
    const a = await aCompany();
    const socket = await halfSent(a.admin);
    await vi.waitFor(() => expect(keysOf(a.organizationId)).toHaveLength(1));
    socket.destroy();
    await vi.waitFor(() => expect(keysOf(a.organizationId)).toEqual([]));
    // The row goes once its bytes went.
    await vi.waitFor(async () => expect(await h.base.daoImport.count({ where: { organizationId: a.organizationId } })).toBe(0));
    await vi.waitFor(async () => expect((await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).statusCode).toBe(201));
  });

  it('sent drop by drop, is cut past its time: no byte kept, the place given back', async () => {
    const a = await aCompany();
    const socket = await halfSent(a.admin);
    const closed = new Promise((resolve) => socket.once('close', resolve));
    await vi.waitFor(() => expect(keysOf(a.organizationId)).toHaveLength(1));
    await closed;
    await vi.waitFor(() => expect(keysOf(a.organizationId)).toEqual([]));
    // The row goes once its bytes went.
    await vi.waitFor(async () => expect(await h.base.daoImport.count({ where: { organizationId: a.organizationId } })).toBe(0));
    expect((await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).statusCode).toBe(201);
  }, 10_000);

  it('answers a real client its 429, body and all, while another upload of the company is under way', async () => {
    const a = await aCompany();
    const socket = await halfSent(a.admin);
    await vi.waitFor(() => expect(keysOf(a.organizationId)).toHaveLength(1));
    const { port } = app.getHttpServer().address() as AddressInfo;
    const big = Buffer.concat([Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="c.pdf"\r\n\r\n%PDF-1.7 `), Buffer.alloc(4 * 1024 * 1024, 0x20), Buffer.from(`\r\n--${BOUNDARY}--\r\n`)]);
    const refused = await fetch(`http://127.0.0.1:${port}/dao-imports`, {
      method: 'POST',
      headers: { authorization: `Bearer ${a.admin}`, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
      body: big,
    });
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { errors: { field: string; code: string }[] }).errors).toEqual([expect.objectContaining({ field: 'files', code: 'daoImport.errors.busy' })]);
    socket.destroy();
  });

  it('reads a failed draft again: 200 back in line, 409 one that did not fail, 404 to another company, 403 on one worksite', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const draft = (await call(a.admin, 'POST', '/dao-imports', pdfs(['avis.pdf']))).json() as IDaoImport;
    const again = (bearer: string) => call(bearer, 'POST', `/dao-imports/${draft.id}/read`);

    const notFailed = await again(a.admin);
    expect(notFailed.statusCode).toBe(409);
    expect((notFailed.json() as { errors: { field: string; code: string }[] }).errors).toEqual([expect.objectContaining({ field: 'id', code: 'daoImport.errors.notFailed' })]);

    await h.base.daoImport.update({ where: { id: draft.id }, data: { status: 'failed', failure: 'daoImport.failures.aiDisabled', attempts: 3 } });
    expect((await again(b.admin)).statusCode).toBe(404);
    expect((await again(a.oneSite)).statusCode).toBe(403);
    const read = await again(a.admin);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ id: draft.id, status: 'reading', failure: null, attempts: 0 });
  });
});
