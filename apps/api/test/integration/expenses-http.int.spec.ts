import multipart from '@fastify/multipart';
import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXPENSE_ERRORS, ExpensePaidFrom, ExpenseType, ExternalRole, Permission, UserRole, type ICreateExpense, type IExpenseWorker, type IExpense, type IExpenseEquipment } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import {
  CancelExpenseHandler,
  GetExpenseEquipmentHandler,
  GetExpenseReceiptHandler,
  GetExpensesHandler,
  GetExpenseWorkersHandler,
  GetMyExpensesHandler,
  RecordExpenseHandler,
} from '../../src/app/expense/application/expense.handlers';
import { NewExpense } from '../../src/app/expense/domain/expense';
import { EXPENSE_PORT } from '../../src/app/expense/domain/expense.port';
import { ExpenseRepository } from '../../src/app/expense/infrastructure/expense.repository';
import { ExpenseController } from '../../src/app/expense/presentation/expense.controller';
import { UploadFileHandler } from '../../src/app/files/application/file.handlers';
import { BLOB_STORE, FILE_REPOSITORY, FILE_STORE } from '../../src/app/files/domain/file.ports';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { FilesController } from '../../src/app/files/presentation/files.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { WorksiteRepository } from '../../src/app/worksite/infrastructure/repositories/worksite.repository';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-expenses-http-spec-41d9';
const ISSUER = 'chantia-identity';

/**
 * The expenses through HTTP: the real guards in their order, the real
 * repository through the tenant filter, the real error filter. Another
 * company's expense is exactly what nothing is; a key sent again is the same
 * expense; a cancelled one stays, out of the costs.
 */
describe('the expenses, through HTTP', () => {
  const h = harness();
  const repository = new ExpenseRepository(h.prisma);
  let app: NestFastifyApplication;
  const jwt = new JwtService();

  /** Receipts: found by the real repository, through the tenant filter; only the link is a stand-in, naming its file. */
  const fileRows = new FileRepository(h.prisma);
  const files = {
    findForWorksite: (fileId: string, worksiteId: string, kind: string, uploadedById?: string) =>
      fileRows.findForWorksite(fileId, worksiteId, kind, uploadedById),
    signedLink: async (fileId: string) => ({ url: `https://files.test/${fileId}`, expiresAt: '2026-12-06T10:05:00.000Z' }),
  };

  /** The bytes' keys an upload wrote. */
  const stored: string[] = [];

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER }, storage: { quotaBytes: 1_000_000 } })] }),
        JwtModule.register({}),
      ],
      controllers: [ExpenseController, FilesController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: EXPENSE_PORT, useValue: repository },
        { provide: FILE_STORE, useValue: files },
        { provide: FILE_REPOSITORY, useValue: fileRows },
        { provide: BLOB_STORE, useValue: { available: true, put: async (key: string) => void stored.push(key) } },
        UploadFileHandler,
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        RecordExpenseHandler,
        CancelExpenseHandler,
        GetExpensesHandler,
        GetMyExpensesHandler,
        GetExpenseReceiptHandler,
        GetExpenseWorkersHandler,
        GetExpenseEquipmentHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // As main.ts: the DTOs refuse what they do not take.
    await app.register(multipart);
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with two worksites, and a token per profile: its admin, and accounts holding only the permissions named, on the first worksite. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({
        data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
      });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const token = (id: string, role: UserRole) =>
      jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    /** Only these permissions, on the first worksite only. */
    const holding = async (accountId: string, permissions: Permission[]) => {
      const profile = await h.base.accessProfile.create({
        data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] },
      });
      await h.base.userAccess.deleteMany({ where: { userId: accountId } });
      await h.base.userAccess.create({
        data: { organizationId, userId: accountId, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return { id: accountId, token: await token(accountId, UserRole.WORKER) };
    };
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    const recorder = await holding(accounts[1]!.id, [Permission.EXPENSE_RECORD, Permission.FILE_UPLOAD]);
    const otherRecorder = await holding(accounts[2]!.id, [Permission.EXPENSE_RECORD]);
    const reader = await holding(accounts[3]!.id, [Permission.EXPENSE_READ]);
    const receipt = (worksiteId = first.id, kind = 'expense_receipt', uploadedById = recorder.id) =>
      h.base.storedFile.create({
        data: {
          organizationId,
          worksiteId,
          storageKey: `${organizationId}/${randomUUID()}`,
          kind,
          contentType: 'image/jpeg',
          size: 1000,
          originalName: 'ticket.jpg',
          uploadedById,
        },
      });
    return { organizationId, first, second, admin, recorder, otherRecorder, reader, holding, receipt };
  }

  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

  const FUEL: ICreateExpense = { type: ExpenseType.FUEL, amount: 350_500, spentOn: '2026-12-05', paidFrom: ExpensePaidFrom.WORKSITE_CASH, label: 'Gasoil' };

  it('records an expense on a worksite of one’s scope, with its receipt; nowhere else', async () => {
    const c = await aCompany();
    const ticket = await c.receipt();
    const recorded = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, receiptFileId: ticket.id });
    expect(recorded.statusCode).toBe(201);
    expect(recorded.json()).toMatchObject({ worksiteId: c.first.id, amount: 350_500, hasReceipt: true, recordedById: c.recorder.id, recordedByLabel: 'Test 1', cancelledAt: null, cancelledByLabel: null });
    const row = await h.base.expense.findUniqueOrThrow({ where: { id: (recorded.json() as IExpense).id } });
    expect(row.organizationId).toBe(c.organizationId);

    // Out of scope: not there for them.
    expect((await call(c.recorder.token, 'POST', `/worksites/${c.second.id}/expenses`, FUEL)).statusCode).toBe(404);
    // A plan of the worksite is no receipt; nor another worksite's receipt.
    const plan = await c.receipt(c.first.id, 'plan');
    expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, receiptFileId: plan.id })).statusCode).toBe(400);
    const elsewhere = await c.receipt(c.second.id);
    expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, receiptFileId: elsewhere.id })).statusCode).toBe(400);
    // A receipt is one the caller sent.
    const theirs = await c.receipt(c.first.id, 'expense_receipt', c.otherRecorder.id);
    expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, receiptFileId: theirs.id })).statusCode).toBe(400);
    // A receipt is one expense's: sent again under another key, the expense looks recorded already —
    // its own 409, distinct from a receipt that is not one.
    const again = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 1, receiptFileId: ticket.id });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { errors: { field: string; code: string }[] }).errors).toEqual([
      expect.objectContaining({ field: 'receiptFileId', code: EXPENSE_ERRORS.receiptTaken }),
    ]);
    const notOne = (await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, receiptFileId: plan.id })).json() as {
      errors: { code: string }[];
    };
    expect(notOne.errors.map((error) => error.code)).not.toContain(EXPENSE_ERRORS.receiptTaken);
    // The same answer once that expense is cancelled: the receipt stays its.
    const first = recorded.json() as IExpense;
    expect((await call(c.admin.token, 'POST', `/expenses/${first.id}/cancel`, { reason: 'Doublon' })).statusCode).toBeLessThan(300);
    expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 2, receiptFileId: ticket.id })).statusCode).toBe(409);
  });

  it('keeps another company’s expenses invisible: its id answers exactly as nothing', async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const recorded = (await call(theirs.admin.token, 'POST', `/worksites/${theirs.first.id}/expenses`, FUEL)).json() as IExpense;
    const missing = randomUUID();

    for (const [method, path, payload] of [
      ['POST', 'cancel', { reason: 'non' }],
      ['GET', 'receipt', undefined],
    ] as const) {
      const theirsSeen = await call(mine.admin.token, method, `/expenses/${recorded.id}/${path}`, payload);
      const nothing = await call(mine.admin.token, method, `/expenses/${missing}/${path}`, payload);
      expect(theirsSeen.statusCode).toBe(404);
      expect(theirsSeen.body.replace(recorded.id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
    }
    // Their worksite is not one of mine either; my list does not hold their expense.
    expect((await call(mine.admin.token, 'GET', `/worksites/${theirs.first.id}/expenses`)).statusCode).toBe(404);
    // Through the filter, as my company: not found. (Awaited inside: a Prisma query runs when awaited, in that context.)
    expect(await h.as(mine.organizationId, async () => await h.prisma.expense.findFirst({ where: { id: recorded.id } }))).toBeNull();
    expect(await h.as(theirs.organizationId, async () => await h.prisma.expense.findFirst({ where: { id: recorded.id } }))).not.toBeNull();
    expect(await h.base.expense.findUniqueOrThrow({ where: { id: recorded.id } })).toMatchObject({ cancelledAt: null });
  });

  it('writes nothing on another company’s worksite, even for an administrator: no expense, no photo', async () => {
    const [mine, theirs] = [await aCompany(), await aCompany()];
    // One white pixel.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
    const photo = (worksiteId: string) =>
      app.inject({
        method: 'POST',
        url: `/worksites/${worksiteId}/files`,
        headers: { authorization: `Bearer ${mine.admin.token}`, 'content-type': 'multipart/form-data; boundary=int' },
        payload: Buffer.concat([
          Buffer.from('--int\r\nContent-Disposition: form-data; name="kind"\r\n\r\nsite_photo\r\n--int\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n'),
          png,
          Buffer.from('\r\n--int--\r\n'),
        ]),
      });
    const expense = (worksiteId: string) => call(mine.admin.token, 'POST', `/worksites/${worksiteId}/expenses`, FUEL);
    const rows = async (worksiteId: string) => [await h.base.expense.count({ where: { worksiteId } }), await h.base.storedFile.count({ where: { worksiteId } })];

    for (const write of [expense, photo]) {
      const [refused, nothing] = [await write(theirs.first.id), await write(randomUUID())];
      expect([refused.statusCode, nothing.statusCode]).toEqual([404, 404]);
    }
    expect(await rows(theirs.first.id)).toEqual([0, 0]);
    expect(stored).toEqual([]);

    // The same two requests on a worksite of theirs: written.
    expect([(await expense(mine.first.id)).statusCode, (await photo(mine.first.id)).statusCode]).toEqual([201, 201]);
    expect(await rows(mine.first.id)).toEqual([1, 1]);
    expect(stored).toHaveLength(1);
  });

  it('gives back the expense sent again under its key, refuses other content under it — and records one when two sends meet', async () => {
    const c = await aCompany();
    const key = randomUUID();
    const first = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, clientId: key });
    const again = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, clientId: key });
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(again.json()).toEqual(first.json());
    expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 1, clientId: key })).statusCode).toBe(409);

    // A key already taken: the same 409, and nothing recorded.
    const elsewhere = [
      await call(c.otherRecorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, clientId: key }),
      await call(c.otherRecorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 1, clientId: key }),
      await call(c.admin.token, 'POST', `/worksites/${c.second.id}/expenses`, { ...FUEL, clientId: key }),
    ];
    expect(elsewhere.map((answer) => answer.statusCode)).toEqual([409, 409, 409]);
    expect(new Set(elsewhere.map((answer) => answer.body)).size).toBe(1);
    expect(elsewhere[0]!.body).not.toContain(first.json().id);
    expect(await h.base.expense.count({ where: { organizationId: c.organizationId, clientId: key } })).toBe(1);

    for (let round = 0; round < ROUNDS; round += 1) {
      const raced = randomUUID();
      const results = await atOnce([0, 1].map(() => () => call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, clientId: raced })));
      const answers = results.map((result) => (result as PromiseFulfilledResult<Awaited<ReturnType<typeof call>>>).value);
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
      expect(answers[0]!.json().id).toBe(answers[1]!.json().id);
      expect(await h.base.expense.count({ where: { organizationId: c.organizationId, clientId: raced } })).toBe(1);
    }
  });

  it('shows the whole list to its readers, and to one who only records, their own', async () => {
    const c = await aCompany();
    await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, FUEL);
    await call(c.otherRecorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 9 });

    expect((await call(c.recorder.token, 'GET', `/worksites/${c.first.id}/expenses`)).statusCode).toBe(403);
    const own = (await call(c.recorder.token, 'GET', `/worksites/${c.first.id}/expenses/mine`)).json() as IExpense[];
    expect(own.map((expense) => expense.amount)).toEqual([350_500]);
    const all = (await call(c.reader.token, 'GET', `/worksites/${c.first.id}/expenses`)).json() as IExpense[];
    expect(all.map((expense) => expense.amount).sort((a, b) => a - b)).toEqual([9, 350_500]);
    // Reading is not recording: no « mine » for a reader who never records.
    expect((await call(c.reader.token, 'GET', `/worksites/${c.first.id}/expenses/mine`)).statusCode).toBe(403);
  });

  it('lets the receipt be read by the readers and its author only — another recorder gets nothing', async () => {
    const c = await aCompany();
    const ticket = await c.receipt();
    const recorded = (await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, receiptFileId: ticket.id })).json() as IExpense;
    const url = `/expenses/${recorded.id}/receipt`;
    expect((await call(c.recorder.token, 'GET', url)).json()).toEqual({ url: `https://files.test/${ticket.id}`, expiresAt: '2026-12-06T10:05:00.000Z' });
    expect((await call(c.reader.token, 'GET', url)).statusCode).toBe(200);
    expect((await call(c.otherRecorder.token, 'GET', url)).statusCode).toBe(404);

    // Not one's to read, no receipt, no expense: one and the same answer.
    const bare = (await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, FUEL)).json() as IExpense;
    const missing = randomUUID();
    const bodies = [
      (await call(c.otherRecorder.token, 'GET', url)).body.replace(recorded.id, '<id>'),
      (await call(c.recorder.token, 'GET', `/expenses/${bare.id}/receipt`)).body.replace(bare.id, '<id>'),
      (await call(c.recorder.token, 'GET', `/expenses/${missing}/receipt`)).body.replace(missing, '<id>'),
    ];
    expect(new Set(bodies).size).toBe(1);
  });

  it('cancels with a reason, once; the costs no longer count it', async () => {
    const c = await aCompany();
    const kept = (await call(c.admin.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 100_000 })).json() as IExpense;
    const wrong = (await call(c.admin.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, amount: 999_000 })).json() as IExpense;
    const costs = () => h.as(c.organizationId, () => new WorksiteRepository(h.prisma).findCostInputs(c.first.id));
    expect((await costs()).expenses.map((expense) => expense.amount).sort((a, b) => a - b)).toEqual([100_000, 999_000]);

    // Recording is not managing.
    expect((await call(c.recorder.token, 'POST', `/expenses/${wrong.id}/cancel`, { reason: 'doublon' })).statusCode).toBe(403);
    // A reason is said, not blank: nothing cancelled.
    for (const payload of [{ reason: '   ' }, { reason: '' }, {}]) {
      expect((await call(c.admin.token, 'POST', `/expenses/${wrong.id}/cancel`, payload)).statusCode).toBe(400);
    }
    expect(await h.base.expense.findUniqueOrThrow({ where: { id: wrong.id } })).toMatchObject({ cancelledAt: null });
    const cancelled = await call(c.admin.token, 'POST', `/expenses/${wrong.id}/cancel`, { reason: ' Saisie en double ' });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ id: wrong.id, cancelReason: 'Saisie en double', cancelledByLabel: 'Test 0', recordedByLabel: 'Test 0' });
    expect((await call(c.admin.token, 'POST', `/expenses/${wrong.id}/cancel`, { reason: 'encore' })).statusCode).toBe(409);

    expect((await costs()).expenses.map((expense) => expense.amount)).toEqual([100_000]);
    // Still there, with its reason.
    const list = (await call(c.admin.token, 'GET', `/worksites/${c.first.id}/expenses`)).json() as IExpense[];
    expect(list.map((expense) => expense.id).sort()).toEqual([kept.id, wrong.id].sort());
  });

  it('books on any line of the planning — one that got lines under it since it was chosen too, as a phase', async () => {
    const c = await aCompany();
    const task = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, level: 'task', label: 'Déblai', sortOrder: 1 } });
    // Chosen while it was lowest; a line added under it before the expense arrives (docs/22).
    await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, parentId: task.id, level: 'subtask', label: 'Décapage', sortOrder: 1 } });
    const booked = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, taskId: task.id });
    expect(booked.statusCode).toBe(201);
    expect(booked.json()).toMatchObject({ taskId: task.id, taskLabel: 'Déblai' });
  });

  it('books on a task of the worksite only, and then holds its planning: it is not deleted any more', async () => {
    const c = await aCompany();
    const task = await h.base.worksiteTask.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, level: 'task', label: 'Couche de base', sortOrder: 1 },
    });
    const elsewhere = await h.base.worksiteTask.create({
      data: { organizationId: c.organizationId, worksiteId: c.second.id, level: 'task', label: 'Fossés', sortOrder: 1 },
    });
    expect((await call(c.admin.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, taskId: elsewhere.id })).statusCode).toBe(400);
    const booked = (await call(c.admin.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, taskId: task.id })).json() as IExpense;
    expect(booked).toMatchObject({ taskId: task.id, taskLabel: 'Couche de base' });
    // Cancelled, it stays as entered — and still holds the planning.
    await call(c.admin.token, 'POST', `/expenses/${booked.id}/cancel`, { reason: 'doublon' });

    const plans = new WorksitePlanRepository(h.prisma);
    expect(await h.as(c.organizationId, () => plans.deleteAll(c.first.id))).toBe('expenses');
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(1);
  });

  it('holds the amount bounds in the database too, below the API', async () => {
    const c = await aCompany();
    const row = (amount: bigint) =>
      h.base.expense.create({
        data: { organizationId: c.organizationId, worksiteId: c.first.id, amount, date: new Date('2026-12-05T00:00:00Z'), paidFrom: 'company' },
      });
    for (const amount of [0n, -1n, 1_000_000_001n]) {
      await expect(row(amount)).rejects.toThrow(/ck_expenses_amount/);
    }
    await expect(row(1_000_000_000n)).resolves.toMatchObject({ amount: 1_000_000_000n });
  });
  describe('an advance and its worker (docs/21 §3)', () => {
    /** A worker of the company, put on the first worksite as said — or nowhere. */
    async function aWorker(c: Awaited<ReturnType<typeof aCompany>>, name: string, on: 'worksite' | 'task' | 'day' | 'nowhere', extra: { active?: boolean; qualification?: string; hourlyRate?: bigint } = {}) {
      const worker = await h.base.worker.create({ data: { organizationId: c.organizationId, name, ...extra } });
      if (on === 'worksite') {
        await h.base.worksiteWorker.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: worker.id, payMode: 'day', rate: 40_000n } });
      }
      if (on === 'task') {
        const task = await h.base.worksiteTask.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, level: 'task', label: 'Bordures', sortOrder: 1 } });
        await h.base.taskWorker.create({ data: { organizationId: c.organizationId, worksiteTaskId: task.id, workerId: worker.id, payMode: 'day', rate: 40_000n } });
      }
      if (on === 'day') {
        // Taken off since: only their day on it is left.
        await h.base.timesheet.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: worker.id, date: new Date('2026-11-20T00:00:00Z'), hoursWorked: 8, present: true } });
      }
      return worker;
    }
    const advance = (workerId: string | null, extra: Partial<ICreateExpense> = {}): ICreateExpense => ({
      type: ExpenseType.ADVANCE,
      amount: 50_000,
      spentOn: '2026-12-05',
      paidFrom: ExpensePaidFrom.WORKSITE_CASH,
      workerId,
      ...extra,
    });
    const rows = (organizationId: string) => h.base.expense.count({ where: { organizationId } });

    it('gives an advance to a worker ever on the worksite — attached, on a task, or with a day there, active or not', async () => {
      const c = await aCompany();
      for (const [name, on, active] of [['Zied', 'worksite', true], ['Amel', 'task', true], ['Nour', 'day', false]] as const) {
        const worker = await aWorker(c, name, on, { active });
        const sent = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, advance(worker.id));
        expect(sent.statusCode).toBe(201);
        expect(sent.json()).toMatchObject({ type: 'advance', workerId: worker.id, workerName: name });
      }
      // Read back with the worksite's expenses: the worker named, under expense:read.
      const listed = (await call(c.reader.token, 'GET', `/worksites/${c.first.id}/expenses`)).json() as IExpense[];
      expect(listed.map((expense) => expense.workerName).sort()).toEqual(['Amel', 'Nour', 'Zied']);
    });

    it('refuses any other worker with the same 400 — never on this worksite, another company’s, unknown — and on another kind; nothing written', async () => {
      const c = await aCompany();
      const theirs = await aCompany();
      const never = await aWorker(c, 'Hédi', 'nowhere');
      const onSecond = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Sami' } });
      await h.base.worksiteWorker.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, workerId: onSecond.id, payMode: 'day', rate: 40_000n } });
      const foreign = await aWorker(theirs, 'Zied', 'worksite');
      const here = await aWorker(c, 'Amel', 'worksite');
      const before = await rows(c.organizationId);
      for (const body of [advance(never.id), advance(onSecond.id), advance(foreign.id), advance(randomUUID()), { ...FUEL, workerId: here.id }]) {
        const refused = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, body);
        expect(refused.statusCode).toBe(400);
        expect((refused.json() as { errors: { field: string; code: string }[] }).errors).toEqual([expect.objectContaining({ field: 'workerId', code: EXPENSE_ERRORS.invalid })]);
      }
      expect(await rows(c.organizationId)).toBe(before);
      expect(await rows(theirs.organizationId)).toBe(0);
    });

    it('answers alike whoever the worker is, when the body is wrong elsewhere or the kind is not an advance', async () => {
      const c = await aCompany();
      const here = await aWorker(c, 'Zied', 'worksite');
      const strangers = [randomUUID(), (await aWorker(c, 'Hédi', 'nowhere')).id];
      const post = (body: ICreateExpense) => call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, body);
      const said = async (body: ICreateExpense) => {
        const reply = await post(body);
        return { status: reply.statusCode, body: reply.json() as unknown };
      };
      for (const wrong of [(workerId: string) => advance(workerId, { amount: 0 }), (workerId: string) => ({ ...FUEL, workerId })]) {
        const known = await said(wrong(here.id));
        expect(known.status).toBe(400);
        for (const stranger of strangers) {
          expect(await said(wrong(stranger))).toEqual(known);
        }
      }
      expect(await rows(c.organizationId)).toBe(0);
    });

    it('still takes an advance without a worker — out of the pay, as before', async () => {
      const c = await aCompany();
      const sent = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, advance(null));
      expect(sent.statusCode).toBe(201);
      expect(sent.json()).toMatchObject({ workerId: null, workerName: null });
    });

    it('takes the worker into its key: the same advance again is 200, to another worker 409', async () => {
      const c = await aCompany();
      const [zied, amel] = [await aWorker(c, 'Zied', 'worksite'), await aWorker(c, 'Amel', 'worksite')];
      const clientId = randomUUID();
      expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, advance(zied.id, { clientId }))).statusCode).toBe(201);
      expect((await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, advance(zied.id, { clientId }))).statusCode).toBe(200);
      const other = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, advance(amel.id, { clientId }));
      expect(other.statusCode).toBe(409);
      expect((other.json() as { errors: { code: string }[] }).errors[0]!.code).toBe(EXPENSE_ERRORS.clientIdTaken);
    });

    it('lists who an advance may go to — the active team, names only — to one who records, on their worksite only', async () => {
      const c = await aCompany();
      await aWorker(c, 'Zied', 'worksite');
      await aWorker(c, 'Amel', 'task');
      await aWorker(c, 'Nour', 'worksite', { active: false });
      await aWorker(c, 'Hédi', 'day');
      await aWorker(c, 'Sami', 'nowhere');
      const team = await call(c.recorder.token, 'GET', `/worksites/${c.first.id}/expenses/workers`);
      expect(team.statusCode).toBe(200);
      const listed = team.json() as IExpenseWorker[];
      expect(listed.map((worker) => worker.name)).toEqual(['Amel', 'Zied']);
      expect(Object.keys(listed[0]!).sort()).toEqual(['id', 'name']);
      // Another worksite: out of the recorder's scope.
      expect((await call(c.recorder.token, 'GET', `/worksites/${c.second.id}/expenses/workers`)).statusCode).toBe(404);
      // A reader who does not record: not theirs.
      expect((await call(c.reader.token, 'GET', `/worksites/${c.first.id}/expenses/workers`)).statusCode).toBe(403);
    });

    it('tells two of the same name apart by their trade — of this worksite only, and never copied into the advance', async () => {
      const c = await aCompany();
      const mason = await aWorker(c, 'Ali Ben Salah', 'worksite', { qualification: 'Maçon', hourlyRate: 5_000n });
      const welder = await aWorker(c, 'ALI  Ben Salah', 'task', { qualification: 'Soudeur' });
      const amel = await aWorker(c, 'Amel', 'worksite', { qualification: 'Grutière' });
      // The same name elsewhere: not in this list, so Amel's trade is not said.
      await aWorker(c, 'Amel', 'nowhere', { qualification: 'Coffreuse' });
      const listed = async () => (await call(c.recorder.token, 'GET', `/worksites/${c.first.id}/expenses/workers`)).json() as IExpenseWorker[];
      const byId = (list: IExpenseWorker[]) => new Map(list.map((worker) => [worker.id, worker]));
      const apart = byId(await listed());
      expect(apart.size).toBe(3);
      expect(apart.get(mason.id)).toEqual({ id: mason.id, name: 'Ali Ben Salah', qualification: 'Maçon' });
      expect(apart.get(welder.id)).toEqual({ id: welder.id, name: 'ALI  Ben Salah', qualification: 'Soudeur' });
      expect(apart.get(amel.id)).toEqual({ id: amel.id, name: 'Amel' });

      await h.base.worker.updateMany({ where: { id: { in: [mason.id, welder.id] } }, data: { qualification: null } });
      const alike = byId(await listed());
      expect([alike.get(mason.id), alike.get(welder.id)]).toEqual([
        { id: mason.id, name: 'Ali Ben Salah', alike: true },
        { id: welder.id, name: 'ALI  Ben Salah', alike: true },
      ]);

      await h.base.worker.update({ where: { id: mason.id }, data: { qualification: 'Maçon' } });
      const given = await call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, type: ExpenseType.ADVANCE, workerId: mason.id });
      expect([given.statusCode, given.body.includes('Maçon')]).toEqual([201, false]);
    });

    it('never lists them to an outside party, whatever their profile holds', async () => {
      const c = await aCompany();
      await aWorker(c, 'Amel', 'worksite');
      for (const externalRole of Object.values(ExternalRole)) {
        const account = await h.as(c.organizationId, () =>
          h.users.save(
            User.create({ id: randomUUID(), organizationId: c.organizationId, email: `${randomUUID().slice(0, 8)}@ext.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole }),
          ),
        );
        const { token } = await c.holding(account.id, [Permission.EXPENSE_RECORD]);
        const refused = await call(token, 'GET', `/worksites/${c.first.id}/expenses/workers`);
        expect([externalRole, refused.statusCode]).toEqual([externalRole, 403]);
      }
    });
  });

  describe('the machine a fuel or repair expense pays (docs/30 §12.4)', () => {
    type Company = Awaited<ReturnType<typeof aCompany>>;
    const date = (day: string) => new Date(`${day}T00:00:00Z`);
    /** A machine of that company, assigned to that worksite from the 3rd to the 5th of December — or nowhere. */
    async function aMachine(c: Company, designation: string, fleetNumber: string | null, worksiteId: string | null = c.first.id) {
      const type = await h.base.equipmentType.findFirstOrThrow();
      const machine = await h.base.equipment.create({
        data: { organizationId: c.organizationId, typeId: type.id, designation, fleetNumber, acquisitionMethod: 'cash_purchase', acquisitionDate: date('2026-01-01') },
      });
      if (worksiteId) {
        await h.base.equipmentAssignment.create({
          data: { organizationId: c.organizationId, equipmentId: machine.id, worksiteId, startDate: date('2026-12-03'), endDate: date('2026-12-05'), pricing: {}, cost: 0n },
        });
      }
      return machine;
    }
    const pay = (c: Company, over: Partial<ICreateExpense>) => call(c.recorder.token, 'POST', `/worksites/${c.first.id}/expenses`, { ...FUEL, ...over });
    const offered = async (c: Company, on: string) => {
      const reply = await call(c.recorder.token, 'GET', `/worksites/${c.first.id}/expenses/equipment?on=${on}`);
      expect(reply.statusCode).toBe(200);
      return reply.json() as IExpenseEquipment[];
    };
    const problems = (reply: { json: () => unknown }) => (reply.json() as { errors: { field: string; code: string }[] }).errors.map((error) => `${error.field}:${error.code}`);

    it('names it when read, one since out of the fleet too; another kind pays none', async () => {
      const c = await aCompany();
      const grader = await aMachine(c, 'Niveleuse', 'NIV-2');
      const roller = await aMachine(c, 'Compacteur', null);
      const paid = await pay(c, { equipmentId: grader.id });
      expect(paid.statusCode).toBe(201);
      expect(paid.json()).toMatchObject({ equipmentId: grader.id, equipmentLabel: 'Niveleuse · NIV-2' });
      // Its bill comes after it left: still the machine that was here that day.
      await h.base.equipment.update({ where: { id: roller.id }, data: { deletedAt: new Date() } });
      expect((await pay(c, { type: ExpenseType.REPAIR, equipmentId: roller.id })).statusCode).toBe(201);
      expect((await pay(c, {})).json()).toMatchObject({ equipmentId: null, equipmentLabel: null });
      const list = (await call(c.reader.token, 'GET', `/worksites/${c.first.id}/expenses`)).json() as IExpense[];
      expect(list.map((expense) => expense.equipmentLabel).sort()).toEqual(['Compacteur', 'Niveleuse · NIV-2', null]);
      const other = await pay(c, { type: ExpenseType.MATERIALS, equipmentId: grader.id });
      expect(other.statusCode).toBe(400);
      expect(problems(other)).toEqual(['equipmentId:form.errors.invalid']);
    });

    it('offers and takes the same machines: this company’s, on this worksite, the first and last day included', async () => {
      const [c, b] = [await aCompany(), await aCompany()];
      const second = await aMachine(c, 'Niveleuse', 'NIV-2');
      const first = await aMachine(c, 'Niveleuse', 'NIV-1');
      const elsewhere = await aMachine(c, 'Grue', 'GRU-1', c.second.id);
      const idle = await aMachine(c, 'Pelle', 'PEL-1', null);
      const theirs = await aMachine(b, 'Pelle', 'PEL-9');
      for (const on of ['2026-12-03', '2026-12-05']) {
        // By designation, then fleet number; nothing of a price.
        expect(await offered(c, on)).toEqual([
          { id: first.id, designation: 'Niveleuse', fleetNumber: 'NIV-1' },
          { id: second.id, designation: 'Niveleuse', fleetNumber: 'NIV-2' },
        ]);
        expect((await pay(c, { spentOn: on, equipmentId: second.id })).statusCode).toBe(201);
      }
      const recorded = await h.base.expense.count({ where: { organizationId: c.organizationId } });
      const unknown = await pay(c, { equipmentId: randomUUID() });
      expect(unknown.statusCode).toBe(400);
      expect(problems(unknown)).toEqual(['equipmentId:form.errors.invalid']);
      for (const refused of [
        await pay(c, { equipmentId: theirs.id }),
        await pay(c, { equipmentId: elsewhere.id }),
        await pay(c, { equipmentId: idle.id }),
        await pay(c, { spentOn: '2026-12-02', equipmentId: second.id }),
        await pay(c, { spentOn: '2026-12-06', equipmentId: second.id }),
      ]) {
        expect(refused.statusCode).toBe(400);
        expect((refused.json() as { errors: unknown }).errors).toEqual((unknown.json() as { errors: unknown }).errors);
      }
      for (const on of ['2026-12-02', '2026-12-06']) {
        expect(await offered(c, on)).toEqual([]);
      }
      expect(await h.base.expense.count({ where: { organizationId: c.organizationId } })).toBe(recorded);
    });

    it('lists them to one who records, on their worksite only, for a day', async () => {
      const c = await aCompany();
      const ask = (token: string, worksiteId: string, query: string) => call(token, 'GET', `/worksites/${worksiteId}/expenses/equipment${query}`);
      expect((await ask(c.recorder.token, c.second.id, '?on=2026-12-05')).statusCode).toBe(404);
      expect((await ask(c.reader.token, c.first.id, '?on=2026-12-05')).statusCode).toBe(403);
      for (const query of ['', '?on=', '?on=2026-02-31', '?on=2026-12-05&on=2026-12-04']) {
        const refused = await ask(c.recorder.token, c.first.id, query);
        expect(refused.statusCode).toBe(400);
        expect(problems(refused)).toEqual(['on:form.errors.invalid']);
      }
    });

    it('never lists them to an outside party, whatever their profile holds', async () => {
      const c = await aCompany();
      await aMachine(c, 'Niveleuse', 'NIV-2');
      for (const externalRole of Object.values(ExternalRole)) {
        const account = await h.as(c.organizationId, () =>
          h.users.save(
            User.create({ id: randomUUID(), organizationId: c.organizationId, email: `${randomUUID().slice(0, 8)}@ext.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole }),
          ),
        );
        const { token } = await c.holding(account.id, [Permission.EXPENSE_RECORD]);
        // Their worksite all the same: its expenses are refused, not hidden.
        const refused = await call(token, 'GET', `/worksites/${c.first.id}/expenses/equipment?on=2026-12-05`);
        expect([externalRole, refused.statusCode]).toEqual([externalRole, 403]);
      }
    });

    it('takes it into the key: the same again is 200, its assignment gone too; another machine or none is 409', async () => {
      const c = await aCompany();
      const [grader, roller] = [await aMachine(c, 'Niveleuse', 'NIV-2'), await aMachine(c, 'Compacteur', null)];
      const clientId = randomUUID();
      const first = await pay(c, { clientId, equipmentId: grader.id });
      expect(first.statusCode).toBe(201);
      for (const equipmentId of [roller.id, null, undefined]) {
        const other = await pay(c, { clientId, equipmentId });
        expect(other.statusCode).toBe(409);
        expect(problems(other)).toEqual([`clientId:${EXPENSE_ERRORS.clientIdTaken}`]);
      }
      await h.base.equipmentAssignment.deleteMany({ where: { equipmentId: grader.id } });
      const again = await pay(c, { clientId, equipmentId: grader.id });
      expect(again.statusCode).toBe(200);
      expect((again.json() as IExpense).id).toBe((first.json() as IExpense).id);
    });

    it('holds in the base: another company’s machine, or another kind', async () => {
      const [c, b] = [await aCompany(), await aCompany()];
      const [ours, theirs] = [await aMachine(c, 'Niveleuse', 'NIV-2'), await aMachine(b, 'Niveleuse', 'NIV-2')];
      const row = (equipmentId: string, type: ExpenseType) =>
        h.base.expense.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, type, amount: 1n, date: date('2026-12-05'), paidFrom: ExpensePaidFrom.COMPANY, equipmentId } });
      await expect(row(theirs.id, ExpenseType.FUEL)).rejects.toThrow(/fk_expenses_equipment/);
      await expect(row(ours.id, ExpenseType.MATERIALS)).rejects.toThrow(/ck_expenses_equipment_type/);
      // The machine that reaches the insert all the same: the one refusal, never a 500.
      const expense = NewExpense.create({ id: randomUUID(), organizationId: c.organizationId, worksiteId: c.first.id, recordedBy: { id: c.recorder.id, label: 'Ali' }, data: { ...FUEL, equipmentId: theirs.id } });
      await expect(h.as(c.organizationId, () => repository.record(expense))).rejects.toMatchObject({ fieldErrors: [{ field: 'equipmentId', code: 'form.errors.invalid' }] });
    });
  });
});
