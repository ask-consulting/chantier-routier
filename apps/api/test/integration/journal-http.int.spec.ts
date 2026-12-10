import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JOURNAL_ERRORS, JournalEntryKind, JournalWeather, Permission, UserRole, type IJournalDay, type IJournalDaySummary, type IJournalEntry } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { FILE_STORE } from '../../src/app/files/domain/file.ports';
import { JOURNAL_HANDLERS } from '../../src/app/journal/application/journal.handlers';
import { addDays, tunisDay } from '../../src/app/journal/domain/journal-rules';
import { JOURNAL_PORT } from '../../src/app/journal/domain/journal.port';
import { JournalRepository } from '../../src/app/journal/infrastructure/journal.repository';
import { JournalController } from '../../src/app/journal/presentation/journal.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { atOnce, harness } from './harness';

const SECRET = 'test-only-secret-for-the-journal-http-spec-7c2e';
const ISSUER = 'chantia-identity';

type Refusal = { errors: { field: string; code: string }[] };
const codes = (body: unknown) => (body as Refusal).errors.map((error) => error.code);

/**
 * The site journal through HTTP (docs/19): the real guards, the real
 * repository through the tenant filter, the real error filter. Only the
 * photo links are stand-ins. Days are counted from today in Tunis: the
 * server reads its own clock.
 */
describe('the site journal, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const files = {
    signedLink: async (fileId: string) => ({ url: `https://files.test/${fileId}`, expiresAt: '2026-12-06T10:05:00.000Z' }),
  };

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [JournalController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: JOURNAL_PORT, useValue: new JournalRepository(h.prisma) },
        { provide: FILE_STORE, useValue: files },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...JOURNAL_HANDLERS,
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

  /** A company with two worksites; profiles on the first one only, and an admin everywhere. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({
        data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
      });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const token = (id: string, role: UserRole) =>
      jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (accountIndex: number, permissions: Permission[]) => {
      const account = accounts[accountIndex]!;
      const profile = await h.base.accessProfile.create({
        data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] },
      });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return { id: account.id, token: await token(account.id, UserRole.WORKER) };
    };
    const admin = { id: accounts[0]!.id, token: await token(accounts[0]!.id, UserRole.ADMIN) };
    const writer = await holding(1, [Permission.JOURNAL_READ, Permission.JOURNAL_WRITE]);
    const otherWriter = await holding(2, [Permission.JOURNAL_READ, Permission.JOURNAL_WRITE]);
    const closer = await holding(3, [Permission.JOURNAL_READ, Permission.JOURNAL_WRITE, Permission.JOURNAL_CLOSE]);
    const photo = (worksiteId = first.id, uploadedById = writer.id, kind = 'journal_photo') =>
      h.base.storedFile.create({
        data: { organizationId, worksiteId, storageKey: `${organizationId}/${randomUUID()}`, kind, contentType: 'image/jpeg', size: 1000, originalName: 'p.jpg', uploadedById },
      });
    const task = (worksiteId: string) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId, level: 'task', sortOrder: 1, label: `T-${randomUUID().slice(0, 6)}` } });
    return { organizationId, first, second, admin, writer, otherWriter, closer, photo, task };
  }

  const call = (token: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

  const today = () => tunisDay(new Date());
  const note = (over: Record<string, unknown> = {}) => ({
    kind: JournalEntryKind.INCIDENT,
    text: 'Fuite sur la conduite',
    notedAt: new Date().toISOString(),
    ...over,
  });
  const entries = (worksiteId: string, date: string) => `/worksites/${worksiteId}/journal/${date}/entries`;

  it('takes a note as the caller’s, on the day’s worksite and company, never from the body', async () => {
    const c = await aCompany();
    const yesterday = addDays(today(), -1);
    const taken = await call(c.writer.token, 'POST', entries(c.first.id, yesterday), note({ notedAt: `${yesterday}T09:00:00.000+01:00` }));
    expect(taken.statusCode).toBe(201);
    const entry = taken.json() as IJournalEntry;
    expect(entry).toMatchObject({ date: yesterday, authorId: c.writer.id, authorLabel: 'Test 1', clockAdjusted: false, late: false, taskDropped: false, photos: [] });
    const row = await h.base.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: { day: true } });
    expect([row.organizationId, row.worksiteId, row.day.worksiteId]).toEqual([c.organizationId, c.first.id, c.first.id]);

    // An author named in the body is refused, not taken.
    for (const field of ['authorId', 'organizationId', 'worksiteId']) {
      expect((await call(c.writer.token, 'POST', entries(c.first.id, yesterday), note({ [field]: c.otherWriter.id }))).statusCode).toBe(400);
    }
    // Out of scope; another company's worksite: the same 404.
    const theirs = await aCompany();
    const outOfScope = await call(c.writer.token, 'POST', entries(c.second.id, yesterday), note());
    const otherCompany = await call(c.admin.token, 'POST', entries(theirs.first.id, yesterday), note());
    const nothing = await call(c.admin.token, 'POST', entries(randomUUID(), yesterday), note());
    expect([outOfScope.statusCode, otherCompany.statusCode, nothing.statusCode]).toEqual([404, 404, 404]);
  });

  it('gives the same note back for a key sent again — before any other check — and refuses the key for another', async () => {
    const c = await aCompany();
    const tomorrow = addDays(today(), 1);
    const clientId = randomUUID();
    const body = note({ clientId, notedAt: `${tomorrow}T00:10:00.000+01:00` });
    const first = await call(c.writer.token, 'POST', entries(c.first.id, tomorrow), body);
    expect(first.statusCode).toBe(201);
    // Tomorrow was brought back to today: the replay is on the day sent, not the day kept.
    expect(first.json()).toMatchObject({ date: today(), clockAdjusted: true });

    const reordered = Object.fromEntries(Object.entries(body).reverse());
    const again = await call(c.writer.token, 'POST', entries(c.first.id, tomorrow), reordered);
    expect(again.statusCode).toBe(200);
    expect((again.json() as IJournalEntry).id).toBe((first.json() as IJournalEntry).id);
    expect(await h.base.journalEntry.count({ where: { clientId } })).toBe(1);

    // The same key, said otherwise; by another; on another day: 409.
    for (const [token, url, payload] of [
      [c.writer.token, entries(c.first.id, tomorrow), { ...body, text: 'Autre chose' }],
      [c.otherWriter.token, entries(c.first.id, tomorrow), body],
      [c.writer.token, entries(c.first.id, today()), body],
    ] as const) {
      const refused = await call(token, 'POST', url, payload);
      expect(refused.statusCode).toBe(409);
      expect(codes(refused.json())).toEqual([JOURNAL_ERRORS.clientIdTaken]);
    }

    // Sent twice at once: one note, both answered with it.
    const raced = { ...note(), clientId: randomUUID() };
    const results = await atOnce([0, 1, 2].map(() => () => call(c.writer.token, 'POST', entries(c.first.id, today()), raced)));
    const answers = results.map((result) => (result.status === 'fulfilled' ? result.value : null));
    expect(answers.map((answer) => answer?.statusCode).sort()).toEqual([200, 200, 201]);
    expect(new Set(answers.map((answer) => (answer!.json() as IJournalEntry).id)).size).toBe(1);
  });

  it('brings the day and the time within bounds, and refuses a day further than tomorrow', async () => {
    const c = await aCompany();
    const later = addDays(today(), 2);
    const refused = await call(c.writer.token, 'POST', entries(c.first.id, later), note());
    expect(refused.statusCode).toBe(400);
    expect(codes(refused.json())).toEqual([JOURNAL_ERRORS.inFuture]);
    expect(codes((await call(c.writer.token, 'GET', `/worksites/${c.first.id}/journal/${later}`)).json())).toEqual([JOURNAL_ERRORS.inFuture]);
    expect((await call(c.writer.token, 'POST', entries(c.first.id, '2026-02-30'), note())).statusCode).toBe(400);

    // A time on another day, or after it was received: kept, brought within, said so.
    const past = addDays(today(), -3);
    const moved = (await call(c.writer.token, 'POST', entries(c.first.id, past), note({ notedAt: new Date().toISOString() }))).json() as IJournalEntry;
    expect(moved).toMatchObject({ date: past, clockAdjusted: true, notedAt: new Date(Date.parse(`${addDays(past, 1)}T00:00:00.000+01:00`) - 1).toISOString() });
  });

  it('drops a task not of the worksite, keeps one that is, and refuses a correction of another day', async () => {
    const c = await aCompany();
    const [own, elsewhere] = [await c.task(c.first.id), await c.task(c.second.id)];
    const kept = (await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ taskId: own.id }))).json() as IJournalEntry;
    expect(kept).toMatchObject({ taskId: own.id, taskDropped: false });
    const dropped = await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ taskId: elsewhere.id }));
    expect(dropped.statusCode).toBe(201);
    expect(dropped.json()).toMatchObject({ taskId: null, taskDropped: true });

    const correction = await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ correctsEntryId: kept.id }));
    expect(correction.json()).toMatchObject({ correctsEntryId: kept.id });
    const yesterday = addDays(today(), -1);
    for (const corrects of [kept.id, randomUUID()]) {
      const refused = await call(c.writer.token, 'POST', entries(c.first.id, yesterday), note({ correctsEntryId: corrects }));
      expect(refused.statusCode).toBe(400);
      expect((refused.json() as Refusal).errors[0]).toMatchObject({ field: 'correctsEntryId', code: JOURNAL_ERRORS.invalid });
    }
  });

  it('takes the author’s journal photos of the worksite, in order, each on one note only', async () => {
    const c = await aCompany();
    const [a, b] = [await c.photo(), await c.photo()];
    const taken = (await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ photoFileIds: [b.id, a.id] }))).json() as IJournalEntry;
    expect(taken.photos.map((photo) => photo.fileId)).toEqual([b.id, a.id]);
    const rows = await h.base.journalEntryPhoto.findMany({ where: { entryId: taken.id } });
    expect(rows.every((row) => row.organizationId === c.organizationId)).toBe(true);

    const again = await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ photoFileIds: [a.id] }));
    expect(again.statusCode).toBe(409);
    expect(codes(again.json())).toEqual([JOURNAL_ERRORS.photoTaken]);

    const theirs = await aCompany();
    for (const gone of [
      randomUUID(),
      (await c.photo(c.second.id)).id,
      (await c.photo(c.first.id, c.otherWriter.id)).id,
      (await c.photo(c.first.id, c.writer.id, 'expense_receipt')).id,
      (await theirs.photo(theirs.first.id, theirs.writer.id)).id,
    ]) {
      const refused = await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ photoFileIds: [gone] }));
      expect(refused.statusCode).toBe(400);
      expect(codes(refused.json())).toEqual([JOURNAL_ERRORS.photoGone]);
    }
  });

  it('keeps the weather on its version, asks a reason for a day lost, and closes a day once', async () => {
    const c = await aCompany();
    const day = addDays(today(), -1);
    const weather = (version: number, over: Record<string, unknown> = {}) =>
      call(c.writer.token, 'PUT', `/worksites/${c.first.id}/journal/${day}/weather`, { weather: JournalWeather.RAIN, badWeatherDay: false, badWeatherReason: null, version, ...over });

    const set = await weather(0);
    expect(set.statusCode).toBe(200);
    expect(set.json()).toMatchObject({ weather: JournalWeather.RAIN, version: 1 });
    const stale = await weather(0);
    expect(stale.statusCode).toBe(409);
    expect(codes(stale.json())).toEqual([JOURNAL_ERRORS.weatherChanged]);
    expect((await weather(1, { badWeatherDay: true, badWeatherReason: '  ' })).statusCode).toBe(400);
    expect((await weather(1, { badWeatherDay: true, badWeatherReason: 'Pluie' })).json()).toMatchObject({ badWeatherDay: true, version: 2 });

    const mine = (await call(c.writer.token, 'POST', entries(c.first.id, day), note())).json() as IJournalEntry;
    // Closing needs journal:close.
    expect((await call(c.writer.token, 'POST', `/worksites/${c.first.id}/journal/${day}/close`)).statusCode).toBe(403);
    const closed = await call(c.closer.token, 'POST', `/worksites/${c.first.id}/journal/${day}/close`);
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ closedByLabel: 'Test 3' });
    const row = await h.base.journalDay.findFirstOrThrow({ where: { worksiteId: c.first.id, date: new Date(`${day}T00:00:00Z`) } });
    expect(row.closedById).toBe(c.closer.id);

    for (const refused of [
      await call(c.closer.token, 'POST', `/worksites/${c.first.id}/journal/${day}/close`),
      await weather(2),
      await call(c.writer.token, 'POST', `/journal-entries/${mine.id}/withdraw`, { reason: 'Erreur' }),
    ]) {
      expect(refused.statusCode).toBe(409);
      expect(codes(refused.json())).toEqual([JOURNAL_ERRORS.dayClosed]);
    }
    // A note still comes in, late.
    expect((await call(c.writer.token, 'POST', entries(c.first.id, day), note())).json()).toMatchObject({ late: true });
  });

  it('withdraws one’s own note, another’s only with journal:close, once, with a reason', async () => {
    const c = await aCompany();
    const mine = (await call(c.writer.token, 'POST', entries(c.first.id, today()), note())).json() as IJournalEntry;
    const withdraw = (token: string, reason = 'Écrite par erreur') => call(token, 'POST', `/journal-entries/${mine.id}/withdraw`, { reason });

    const notYours = await withdraw(c.otherWriter.token);
    expect(notYours.statusCode).toBe(403);
    expect(codes(notYours.json())).toEqual([JOURNAL_ERRORS.notYours]);
    expect((await withdraw(c.writer.token, '   ')).statusCode).toBe(400);
    expect((await withdraw(c.writer.token, 'x'.repeat(501))).statusCode).toBe(400);

    const done = await withdraw(c.closer.token);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ withdrawnByLabel: 'Test 3', withdrawnReason: 'Écrite par erreur' });
    expect((await h.base.journalEntry.findUniqueOrThrow({ where: { id: mine.id } })).withdrawnById).toBe(c.closer.id);
    const twice = await withdraw(c.writer.token);
    expect(twice.statusCode).toBe(409);
    expect(codes(twice.json())).toEqual([JOURNAL_ERRORS.alreadyWithdrawn]);
  });

  it('answers another company’s note, or another worksite’s out of scope, exactly as nothing', async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const theirNote = (await call(theirs.admin.token, 'POST', entries(theirs.first.id, today()), note())).json() as IJournalEntry;
    const elsewhere = (await call(mine.admin.token, 'POST', entries(mine.second.id, today()), note())).json() as IJournalEntry;
    const missing = randomUUID();
    const nothing = await call(mine.admin.token, 'POST', `/journal-entries/${missing}/withdraw`, { reason: 'non' });
    expect(nothing.statusCode).toBe(404);
    for (const [token, id] of [
      [mine.admin.token, theirNote.id],
      [mine.writer.token, elsewhere.id],
    ] as const) {
      const seen = await call(token, 'POST', `/journal-entries/${id}/withdraw`, { reason: 'non' });
      expect(seen.statusCode).toBe(404);
      expect(seen.body.replace(id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
    }
    expect((await h.base.journalEntry.findUniqueOrThrow({ where: { id: theirNote.id } })).withdrawnAt).toBeNull();
  });

  it('lists the days, empty ones too, newest first, 31 at most; an empty day is an empty page', async () => {
    const c = await aCompany();
    await call(c.writer.token, 'POST', entries(c.first.id, today()), note());
    await call(c.writer.token, 'POST', entries(c.first.id, today()), note({ kind: JournalEntryKind.WORK_DONE }));
    const list = await call(c.writer.token, 'GET', `/worksites/${c.first.id}/journal`);
    expect(list.statusCode).toBe(200);
    const days = list.json() as IJournalDaySummary[];
    expect(days).toHaveLength(31);
    expect(days[0]).toMatchObject({ date: today(), entryCount: 2, incidentCount: 1, lateCount: 0, closedAt: null });
    expect(days[1]).toMatchObject({ entryCount: 0, weather: null });

    for (const query of ['?from=2026-01-01&to=2026-03-01', `?from=${today()}&to=${addDays(today(), -1)}`, '?from=hier']) {
      expect((await call(c.writer.token, 'GET', `/worksites/${c.first.id}/journal${query}`)).statusCode).toBe(400);
    }

    const empty = await call(c.writer.token, 'GET', `/worksites/${c.first.id}/journal/${addDays(today(), -5)}`);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({
      version: 0,
      entries: [],
      closedAt: null,
      facts: { present: 0, absent: 0, notRecorded: 0, attendanceValidated: false, equipment: 0, deliveries: [] },
    } satisfies Partial<IJournalDay>);
  });
});
