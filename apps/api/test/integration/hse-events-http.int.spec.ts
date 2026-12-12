import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import multipart from '@fastify/multipart';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEMO_ORGANIZATION_ID, ExternalRole, HSE_ERRORS, HSE_LIMITS, HseEventKind, HseSeverity, MAX_FILE_BYTES, Permission, UserRole, type IActivityPage, type IHseEvent, type IHseEventCreated, type IHsePhotoLink, type IHseTeamMember, type IStoredFile, siteToday } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { DetachWorksiteWorkerHandler } from '../../src/app/planning/application/task-team.handlers';
import { TASK_TEAM_PORT } from '../../src/app/planning/domain/ports/task-team.port';
import { TaskTeamRepository } from '../../src/app/planning/infrastructure/repositories/task-team.repository';
import { TaskTeamController } from '../../src/app/planning/presentation/controllers/task-team.controller';
import { storageConfigFrom } from '../../src/config/storage.config';
import { FileStoreService } from '../../src/app/files/application/file-store.service';
import { GetFileLinkHandler, UploadFileHandler } from '../../src/app/files/application/file.handlers';
import { BLOB_STORE, FILE_REPOSITORY, FILE_STORE } from '../../src/app/files/domain/file.ports';
import { LocalBlobStore } from '../../src/app/files/infrastructure/blob-stores';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { FilesController } from '../../src/app/files/presentation/files.controller';
import { buildTenantPrismaClient } from '../../src/app/shared/prisma/tenant-prisma.client';
import { GetHseEventsHandler, GetHseEventsQuery, HSE_HANDLERS } from '../../src/app/hse/application/hse.handlers';
import { HSE_PORT } from '../../src/app/hse/domain/hse.port';
import { HseRepository } from '../../src/app/hse/infrastructure/hse.repository';
import { HseController } from '../../src/app/hse/presentation/hse.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { User } from '../../src/identity/domain/entities/user.entity';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-hse-events-spec-7c31';
const ISSUER = 'chantia-identity';
const DAY = 86_400_000;

type Refusal = { errors: { field: string; code: string }[] };
const fields = (body: unknown) => (body as Refusal).errors.map((error) => `${error.field}:${error.code}`);

/**
 * The safety reports of a worksite through HTTP (docs/36, HSE-1): the real
 * guards, the real repository through the tenant filter, the real directory
 * for the names. Who reads what is the point: the author their own, without
 * a victim's name; `hse:read` all of them.
 */
describe('the safety reports of a worksite, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const identity = () => new IdentityPrismaService(h.prisma, h.tenant);
  // The photos' bytes, in a folder of this run's own.
  const storage = storageConfigFrom({ FILE_STORAGE_DRIVER: 'local', FILE_STORAGE_LOCAL_DIR: mkdtempSync(join(tmpdir(), 'hse-photos-')) } as NodeJS.ProcessEnv);

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER }, storage })] }),
        JwtModule.register({}),
      ],
      controllers: [HseController, ActivityController, TaskTeamController, FilesController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: HSE_PORT, useValue: new HseRepository(h.prisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(identity()) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(identity()) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...HSE_HANDLERS,
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(h.prisma) },
        GetWorksiteActivityHandler,
        { provide: TASK_TEAM_PORT, useValue: new TaskTeamRepository(h.prisma) },
        DetachWorksiteWorkerHandler,
        { provide: FILE_REPOSITORY, useValue: new FileRepository(h.prisma) },
        { provide: BLOB_STORE, useValue: new LocalBlobStore(storage.local) },
        { provide: FILE_STORE, useClass: FileStoreService },
        UploadFileHandler,
        GetFileLinkHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // As main.ts registers it.
    await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, fieldSize: 1024, parts: 2 } });
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with two worksites; on the first: two foremen (`hse:report`), a safety reader (`hse:read`), a plain reader. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const token = (id: string, role = UserRole.WORKER) => jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[], worksiteIds = [first.id]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) } },
      });
      h.access.changed();
      return { id: account.id, token: await token(account.id) };
    };
    const foreman = await holding(1, [Permission.HSE_REPORT], [first.id, second.id]);
    const other = await holding(2, [Permission.HSE_REPORT]);
    const safety = await holding(3, [Permission.HSE_READ]);
    const reader = await holding(4, []);
    const manager = await holding(0, [Permission.WORKSITE_MANAGE]);
    const worker = async (name: string, worksiteId = first.id, qualification: string | null = null) => {
      const one = await h.base.worker.create({ data: { organizationId, name, qualification } });
      await h.base.worksiteWorker.create({ data: { organizationId, worksiteId, workerId: one.id, payMode: 'day', rate: 40_000n } });
      return one;
    };
    const task = (worksiteId = first.id) => h.base.worksiteTask.create({ data: { organizationId, worksiteId, level: 'task', sortOrder: 1, label: `Tranchée ${randomUUID().slice(0, 4)}` } });
    return { organizationId, accounts, first, second, foreman, other, safety, reader, manager, worker, task, holding, token };
  }

  const send = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const report = (token: string, worksiteId: string, payload: object) => send(token, 'POST', `/worksites/${worksiteId}/hse-events`, payload);
  const list = (token: string, worksiteId: string) => send(token, 'GET', `/worksites/${worksiteId}/hse-events`);
  const one = (token: string, worksiteId: string, eventId: string) => send(token, 'GET', `/worksites/${worksiteId}/hse-events/${eventId}`);
  /** A report of the first worksite of the company the token is of — the event says which. */
  const one_ = async (token: string, eventId: string) => {
    const { worksiteId } = await h.base.hseEvent.findUniqueOrThrow({ where: { id: eventId }, select: { worksiteId: true } });
    return one(token, worksiteId, eventId);
  };
  const nearMiss = (over: Record<string, unknown> = {}) => ({
    requestId: randomUUID(),
    kind: HseEventKind.NEAR_MISS,
    occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
    description: 'Une pelle a reculé sans guide, personne derrière',
    ...over,
  });
  const accident = (victims: string[], over: Record<string, unknown> = {}) => nearMiss({ kind: HseEventKind.ACCIDENT, severity: HseSeverity.FIRST_AID, victims, ...over });
  const count = (organizationId: string) => h.base.hseEvent.count({ where: { organizationId } });

  it('takes an accident, read back by its author without the victim’s name, and by hse:read with it', async () => {
    const c = await aCompany();
    const hurt = await c.worker('Sami Ben Ali');
    const line = await c.task();
    const sent = accident([hurt.id], { taskId: line.id, place: 'PK 2+300', immediateActions: 'Premiers soins sur place' });
    const created = await report(c.foreman.token, c.first.id, sent);
    expect(created.statusCode).toBe(201);
    const event = created.json() as IHseEventCreated;
    expect(event).toMatchObject({ kind: HseEventKind.ACCIDENT, severity: HseSeverity.FIRST_AID, taskId: line.id, place: 'PK 2+300', victims: null, photos: null, photoCount: 0, state: 'open', replayed: false });
    expect(event.reportedByLabel).toEqual(expect.any(String));
    expect(JSON.stringify(event)).not.toContain('Sami');
    expect(JSON.stringify(event)).not.toContain(c.foreman.id);

    const mine = await one(c.foreman.token, c.first.id, event.id);
    expect(mine.statusCode).toBe(200);
    expect((mine.json() as IHseEvent).victims).toBeNull();

    const full = await one(c.safety.token, c.first.id, event.id);
    expect(full.statusCode).toBe(200);
    expect((full.json() as IHseEvent).victims).toEqual([{ workerId: hurt.id, name: 'Sami Ben Ali' }]);
    expect((full.json() as IHseEvent).photos).toEqual([]);
  });

  it('tells the feed a report was made — its kind only, opened under hse:read alone', async () => {
    const c = await aCompany();
    const hurt = await c.worker('Sami Ben Ali');
    const line = await c.task();
    const event = (await report(c.foreman.token, c.first.id, accident([hurt.id], { taskId: line.id, severity: HseSeverity.SERIOUS, place: 'PK 9', immediateActions: 'Évacué' }))).json() as IHseEvent;
    const feed = async (token: string) => {
      const reply = await send(token, 'GET', `/worksites/${c.first.id}/activity`);
      expect(reply.statusCode).toBe(200);
      return { body: reply.body, items: (reply.json() as IActivityPage).items.filter((item) => item.kind === 'hse.reported') };
    };
    // A: worksite:read alone — the line, without the way to it.
    const plain = await feed(c.reader.token);
    expect(plain.items).toHaveLength(1);
    expect(plain.items[0]).toMatchObject({ kind: 'hse.reported', params: { kind: HseEventKind.ACCIDENT }, subjectId: null });
    // B: hse:read — the same line, with the report's id.
    const safety = await feed(c.safety.token);
    expect(safety.items[0]).toMatchObject({ kind: 'hse.reported', subjectId: event.id });
    for (const said of [plain.body, safety.body]) {
      expect(said).not.toMatch(/Sami|serious|PK 9|Évacué|Une pelle|Chute/);
    }
    const stored = await h.base.activityEvent.findFirstOrThrow({ where: { organizationId: c.organizationId, kind: 'hse.reported' } });
    expect(stored).toMatchObject({ subjectId: event.id, subjectLabel: null, actorId: c.foreman.id, taskId: line.id, params: { kind: 'accident' } });
    // Refused, nothing told; given back, told once.
    await report(c.foreman.token, c.first.id, accident([]));
    await report(c.foreman.token, c.first.id, { ...nearMiss(), requestId: (await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } })).requestId });
    expect(await h.base.activityEvent.count({ where: { organizationId: c.organizationId, kind: 'hse.reported' } })).toBe(1);
    // Never a name on it, by the database.
    // Written past ActivityLog on purpose, as a faulty module would: the database still says no.
    const insert = (kind: string, label: string) =>
      h.base.$executeRaw`INSERT INTO "public"."activity_events" ("id", "organization_id", "worksite_id", "kind", "occurred_at", "subject_id", "subject_label", "params")
        VALUES (gen_random_uuid(), ${c.organizationId}::uuid, ${c.first.id}::uuid, ${kind}, now(), ${event.id}::uuid, ${label}, '{}'::jsonb)`;
    for (const kind of ['hse.reported', 'safety_talk.held']) {
      await expect(insert(kind, 'Sami')).rejects.toThrow(/ck_activity_events_hse_unnamed/);
    }
    expect(await insert('journal.noted', 'Note')).toBe(1);
  });

  it('lists all reports under hse:read, the author’s own under hse:report — another’s is unknown to them, and nothing to a plain reader', async () => {
    const c = await aCompany();
    const mine = (await report(c.foreman.token, c.first.id, nearMiss())).json() as IHseEvent;
    const theirs = (await report(c.other.token, c.first.id, nearMiss({ occurredAt: new Date(Date.now() - 7_200_000).toISOString() }))).json() as IHseEvent;

    expect(((await list(c.safety.token, c.first.id)).json() as IHseEvent[]).map((e) => e.id)).toEqual([mine.id, theirs.id]);
    expect(((await list(c.foreman.token, c.first.id)).json() as IHseEvent[]).map((e) => e.id)).toEqual([mine.id]);
    expect(((await list(c.other.token, c.first.id)).json() as IHseEvent[]).map((e) => e.id)).toEqual([theirs.id]);

    // Another's report, to an author: as unknown as a made-up id.
    const another = await one(c.foreman.token, c.first.id, theirs.id);
    const madeUp = await one(c.foreman.token, c.first.id, randomUUID());
    expect(another.statusCode).toBe(404);
    expect(madeUp.statusCode).toBe(404);
    // Read on the wrong worksite: unknown too.
    expect((await one(c.safety.token, c.second.id, mine.id)).statusCode).toBe(404);

    expect((await list(c.reader.token, c.first.id)).statusCode).toBe(403);
    expect((await one(c.reader.token, c.first.id, mine.id)).statusCode).toBe(403);
    expect((await report(c.reader.token, c.first.id, nearMiss())).statusCode).toBe(403);
    expect((await report(c.safety.token, c.first.id, nearMiss())).statusCode).toBe(403);
    expect(await count(c.organizationId)).toBe(2);
  });

  it('gives the same report back under its key — even twice at once — and 409 for another author or worksite', async () => {
    const c = await aCompany();
    const sent = nearMiss();
    const results = await atOnce([() => report(c.foreman.token, c.first.id, sent), () => report(c.foreman.token, c.first.id, sent)]);
    const replies = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
    expect(replies.map((r) => r?.statusCode).sort()).toEqual([200, 201]);
    const ids = replies.map((r) => (r!.json() as IHseEvent).id);
    expect(ids[0]).toBe(ids[1]);
    expect(await count(c.organizationId)).toBe(1);

    // Another report under the key: refused, never said kept, and the one kept stays as it was.
    for (const other of [{ description: 'Autre chose' }, { place: 'PK 9' }, { occurredAt: new Date(Date.now() - 30 * DAY).toISOString() }]) {
      const changed = await report(c.foreman.token, c.first.id, { ...sent, ...other });
      expect([changed.statusCode, fields(changed.json())]).toEqual([409, [`requestId:${HSE_ERRORS.requestIdTaken}`]]);
      expect(changed.body).not.toContain(ids[0]);
    }
    expect((await one(c.foreman.token, c.first.id, ids[0]!)).json()).toMatchObject({ description: sent.description, place: null, occurredAt: sent.occurredAt });

    const byAnother = await report(c.other.token, c.first.id, sent);
    expect(byAnother.statusCode).toBe(409);
    expect(fields(byAnother.json())).toEqual([`requestId:${HSE_ERRORS.requestIdTaken}`]);
    expect(JSON.stringify(byAnother.json())).not.toContain(ids[0]);
    const elsewhere = await report(c.foreman.token, c.second.id, sent);
    expect(elsewhere.statusCode).toBe(409);
    expect(await count(c.organizationId)).toBe(1);
  });

  it('answers a resend without the right exactly as a new report without it', async () => {
    const c = await aCompany();
    const sent = nearMiss();
    expect((await report(c.foreman.token, c.first.id, sent)).statusCode).toBe(201);
    await c.holding(1, [], [c.first.id, c.second.id]);

    const resent = await report(c.foreman.token, c.first.id, sent);
    const fresh = await report(c.foreman.token, c.first.id, nearMiss());
    expect(resent.statusCode).toBe(403);
    expect(resent.statusCode).toBe(fresh.statusCode);
    expect(resent.json()).toEqual(fresh.json());
    expect(resent.body).not.toContain(sent.requestId);
    // Reading went with the right too.
    expect((await list(c.foreman.token, c.first.id)).statusCode).toBe(403);
  });

  it('refuses what a report must say, every field at once, and writes nothing', async () => {
    const c = await aCompany();
    const cases: [object, string[]][] = [
      [accident([]), [`victims:${HSE_ERRORS.victimsRequired}`]],
      [accident([randomUUID()], { severity: undefined }), [`severity:${HSE_ERRORS.severityRequired}`]],
      [nearMiss({ severity: HseSeverity.MEDICAL, victims: [] }), [`victims:${HSE_ERRORS.invalid}`, `severity:${HSE_ERRORS.invalid}`]],
      [nearMiss({ occurredAt: new Date(Date.now() - 8 * DAY).toISOString() }), [`occurredAt:${HSE_ERRORS.occurredTooLongAgo}`]],
      [nearMiss({ occurredAt: new Date(Date.now() + 3_600_000).toISOString() }), [`occurredAt:${HSE_ERRORS.occurredInFuture}`]],
      [nearMiss({ description: '   ' }), ['description:form.errors.description.matches']],
      [nearMiss({ photoIds: [randomUUID()] }), [`photoIds:${HSE_ERRORS.invalid}`]],
      [nearMiss({ taskId: (await c.task(c.second.id)).id }), [`taskId:${HSE_ERRORS.invalid}`]],
    ];
    for (const [payload, expected] of cases) {
      const reply = await report(c.foreman.token, c.first.id, payload);
      expect(reply.statusCode, JSON.stringify(payload)).toBe(400);
      expect(fields(reply.json()).sort()).toEqual(expected.sort());
    }
    expect(await count(c.organizationId)).toBe(0);
  });

  it('keeps a time a few minutes ahead as the API’s now, never in the future', async () => {
    const c = await aCompany();
    const before = Date.now();
    const reply = await report(c.foreman.token, c.first.id, nearMiss({ occurredAt: new Date(before + 5 * 60_000).toISOString() }));
    expect(reply.statusCode).toBe(201);
    expect(Date.parse((reply.json() as IHseEvent).occurredAt)).toBeLessThanOrEqual(Date.now());
  });

  it('names only workers on this worksite at the writing — not another site’s, another company’s, nor a deleted one', async () => {
    const c = await aCompany();
    const b = await aCompany();
    const there = await c.worker('Ali');
    const onSecond = await c.worker('Mehdi', c.second.id);
    const theirs = await b.worker('Karim');
    const gone = await c.worker('Nizar');
    await h.base.worker.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    for (const victim of [onSecond.id, theirs.id, gone.id, randomUUID()]) {
      const reply = await report(c.foreman.token, c.first.id, accident([there.id, victim]));
      expect(reply.statusCode).toBe(400);
      expect(fields(reply.json())).toEqual([`victims:${HSE_ERRORS.victimNotOnWorksite}`]);
    }
    expect(await count(c.organizationId)).toBe(0);
    expect((await report(c.foreman.token, c.first.id, accident([there.id]))).statusCode).toBe(201);
  });

  it('keeps a report whole when its victim leaves the team after it, through the team’s own route', async () => {
    const c = await aCompany();
    const hurt = await c.worker('Sami');
    const event = (await report(c.foreman.token, c.first.id, accident([hurt.id]))).json() as IHseEvent;
    const assignment = await h.base.worksiteWorker.findFirstOrThrow({ where: { workerId: hurt.id, worksiteId: c.first.id } });
    expect((await send(c.manager.token, 'DELETE', `/worksite-workers/${assignment.id}`)).statusCode).toBe(204);
    const read = (await one(c.safety.token, c.first.id, event.id)).json() as IHseEvent;
    expect(read).toMatchObject({ id: event.id, kind: HseEventKind.ACCIDENT, victims: [{ workerId: hurt.id, name: 'Sami' }] });
    // Gone from the team, no more a victim to name in a new report.
    const again = await report(c.foreman.token, c.first.id, accident([hurt.id]));
    expect(fields(again.json())).toEqual([`victims:${HSE_ERRORS.victimNotOnWorksite}`]);
  });

  it('holds the safety rights per worksite: hse:read on one, worksite:read alone on the other', async () => {
    const c = await aCompany();
    const theirs = (await report(c.foreman.token, c.second.id, nearMiss())).json() as IHseEvent;
    const account = c.accounts[3]!;
    await h.base.userAccess.deleteMany({ where: { userId: account.id } });
    const profile = (permissions: Permission[]) => h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
    const onFirst = await profile([Permission.WORKSITE_READ, Permission.HSE_READ, Permission.HSE_REPORT]);
    const onSecond = await profile([Permission.WORKSITE_READ]);
    for (const [profileId, worksiteId] of [[onFirst.id, c.first.id], [onSecond.id, c.second.id]] as const) {
      await h.base.userAccess.create({ data: { organizationId: c.organizationId, userId: account.id, profileId, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId }] } } });
    }
    h.access.changed();
    const token = await c.token(account.id);
    expect((await list(token, c.first.id)).statusCode).toBe(200);
    expect((await list(token, c.second.id)).statusCode).toBe(403);
    expect((await one(token, c.second.id, theirs.id)).statusCode).toBe(403);
    expect((await report(token, c.second.id, nearMiss())).statusCode).toBe(403);
    expect((await report(token, c.first.id, nearMiss())).statusCode).toBe(201);
  });

  it('refuses an outside party on every route — 403, even holding the safety rights on the worksite', async () => {
    const c = await aCompany();
    const event = (await report(c.foreman.token, c.first.id, nearMiss())).json() as IHseEvent;
    const account = await h.as(c.organizationId, () =>
      h.users.save(
        User.create({
          id: randomUUID(),
          organizationId: c.organizationId,
          email: `${randomUUID().slice(0, 8)}@moe.int.test`,
          passwordHash: 'scrypt$test',
          firstName: 'Nadia',
          lastName: 'Gharbi',
          role: UserRole.WORKER,
          active: true,
          joinedAt: new Date(),
          externalRole: ExternalRole.ENGINEER,
        }),
      ),
    );
    // Every safety right, on this worksite: what no outside profile gives, written straight.
    const profile = await h.base.accessProfile.create({
      data: { organizationId: c.organizationId, name: `x-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.HSE_REPORT, Permission.HSE_READ, Permission.HSE_MANAGE] },
    });
    await h.base.userAccess.create({
      data: { organizationId: c.organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } },
    });
    h.access.changed();
    const outside = await c.token(account.id);
    expect((await report(outside, c.first.id, nearMiss())).statusCode).toBe(403);
    expect((await list(outside, c.first.id)).statusCode).toBe(403);
    expect((await send(outside, 'GET', `/worksites/${c.first.id}/hse-events/team?date=${siteToday(new Date())}`)).statusCode).toBe(403);
    expect((await one(outside, c.first.id, event.id)).statusCode).toBe(403);
    expect((await send(outside, 'POST', `/worksites/${c.first.id}/hse-events/${event.id}/cancel`, { reason: 'Doublon' })).statusCode).toBe(403);
    expect(await h.base.hseEvent.count({ where: { worksiteId: c.first.id } })).toBe(1);
  });

  it('never reaches another company’s worksite or report: as unknown', async () => {
    const a = await aCompany();
    const b = await aCompany();
    const event = (await report(a.foreman.token, a.first.id, nearMiss())).json() as IHseEvent;
    expect((await report(b.foreman.token, a.first.id, nearMiss())).statusCode).toBe(404);
    expect((await list(b.safety.token, a.first.id)).statusCode).toBe(404);
    expect((await one(b.safety.token, a.first.id, event.id)).statusCode).toBe(404);
    expect((await one(b.safety.token, b.first.id, event.id)).statusCode).toBe(404);
    // Its key, in another company: its own, another report.
    expect((await report(b.foreman.token, b.first.id, nearMiss({ requestId: (await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } })).requestId }))).statusCode).toBe(201);
  });

  it('holds a report in the database: kind and severity together, never deleted, frozen once cancelled but for an account erased or its keeping ended', async () => {
    const c = await aCompany();
    const hurt = await c.worker('Sami');
    const line = await c.task();
    const event = (await report(c.foreman.token, c.first.id, accident([hurt.id], { taskId: line.id, place: 'Dépôt' }))).json() as IHseEvent;
    const where = { id: event.id };

    // The CHECKs, on a report written by hand: an update without its version is the trigger's to refuse.
    const written = (data: object) =>
      h.base.hseEvent.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, requestId: randomUUID(), kind: 'accident', severity: 'medical', occurredAt: new Date(), description: 'x', ...data } });
    await expect(written({ severity: null })).rejects.toThrow(/ck_hse_events_severity_kind/);
    await expect(written({ kind: 'near_miss' })).rejects.toThrow(/ck_hse_events_severity_kind/);
    await expect(written({ kind: 'fall' })).rejects.toThrow(/ck_hse_events_kind/);
    await expect(h.base.hseEvent.delete({ where })).rejects.toThrow(/never deleted/);
    // A plan line with a report on it is not deleted, nor a worker named in one.
    await expect(h.base.worksiteTask.delete({ where: { id: line.id } })).rejects.toThrow(/fk_hse_events_worksite_tasks|Foreign key/);
    await expect(h.base.worker.delete({ where: { id: hurt.id } })).rejects.toThrow(/fk_hse_event_victims_workers|Foreign key/);
    // A victim of another company: never, by the composite key.
    const theirs = await (await aCompany()).worker('Karim');
    // Written with its report, in one transaction, for the trigger to let it reach the key.
    await expect(
      h.base.$transaction(async (tx) => {
        const fresh = await tx.hseEvent.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, requestId: randomUUID(), kind: 'accident', severity: 'medical', occurredAt: new Date(), description: 'x' } });
        await tx.hseEventVictim.create({ data: { eventId: fresh.id, workerId: theirs.id, organizationId: c.organizationId, worksiteId: c.first.id } });
      }),
    ).rejects.toThrow(/fk_hse_event_victims_workers|Foreign key/);
    // Outside the writing of its report, no victim added nor taken away.
    await expect(h.base.hseEventVictim.create({ data: { eventId: event.id, workerId: (await c.worker('Nour')).id, organizationId: c.organizationId, worksiteId: c.first.id } })).rejects.toThrow(/only with its correction/);
    await expect(h.base.hseEventVictim.deleteMany({ where: { eventId: event.id } })).rejects.toThrow(/only with its correction/);

    await h.base.hseEvent.update({ where, data: { cancelledAt: new Date(), cancelledById: c.safety.id, cancelReason: 'Doublon' } });
    await expect(h.base.hseEventVictim.create({ data: { eventId: event.id, workerId: (await c.worker('Ali')).id, organizationId: c.organizationId, worksiteId: c.first.id } })).rejects.toThrow(/cancelled hse_event/);
    await expect(h.base.hseEvent.update({ where, data: { place: 'Ailleurs' } })).rejects.toThrow(/cancelled hse_event is never changed/);
    await expect(h.base.hseEventVictim.deleteMany({ where: { eventId: event.id } })).rejects.toThrow(/cancelled hse_event/);
    // Its author erased: the id alone goes, nothing else with it — as the key's SET NULL does it, without touching updated_at.
    const sql = (set: string) => h.base.$executeRawUnsafe(`UPDATE "public"."hse_events" SET ${set} WHERE "id" = '${event.id}'::uuid`);
    await expect(sql(`"reported_by_id" = NULL, "place" = 'Ailleurs'`)).rejects.toThrow(/never changed/);
    await expect(sql(`"reported_by_id" = NULL, "updated_at" = now()`)).rejects.toThrow(/never changed/);
    await sql(`"reported_by_id" = NULL`);
    await sql(`"cancelled_by_id" = NULL`);

    // The end of keeping, for this report only: what it says emptied, nothing else.
    const EMPTIED = `"description" = NULL, "place" = NULL, "immediate_actions" = NULL, "cancel_reason" = NULL`;
    const anonymise = (id: string, set: string) =>
      h.base.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${id}, true)`;
        await tx.$executeRawUnsafe(`UPDATE "public"."hse_events" SET ${set} WHERE "id" = '${event.id}'::uuid`);
      });
    await expect(anonymise(randomUUID(), EMPTIED)).rejects.toThrow(/never changed/);
    await expect(anonymise(event.id, `${EMPTIED}, "severity" = 'serious'`)).rejects.toThrow(/never changed/);
    await expect(anonymise(event.id, `"description" = NULL`)).rejects.toThrow(/never changed/);
    // Each of what it says emptied, or none: the description kept is refused too.
    await expect(anonymise(event.id, `"place" = NULL, "immediate_actions" = NULL, "cancel_reason" = NULL`)).rejects.toThrow(/never changed/);
    // Another report, of the same company and of another: untouched by this one's end.
    const sibling = (await report(c.foreman.token, c.first.id, accident([hurt.id], { place: 'Ici' }))).json() as IHseEvent;
    const b = await aCompany();
    const elsewhere = (await report(b.foreman.token, b.first.id, nearMiss({ place: 'Là' }))).json() as IHseEvent;
    // Frozen, as an open report is not: cancelled both, for the door to have something to hold.
    await h.base.hseEvent.updateMany({ where: { id: { in: [sibling.id, elsewhere.id] } }, data: { cancelledAt: new Date(), cancelReason: 'Doublon' } });
    await anonymise(event.id, EMPTIED);
    // The door of one report opens no other: each attempt refused on its own.
    for (const other of [sibling.id, elsewhere.id]) {
      await expect(
        h.base.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${event.id}, true)`;
          await tx.$executeRawUnsafe(`UPDATE "public"."hse_events" SET ${EMPTIED} WHERE "id" = '${other}'::uuid`);
        }),
      ).rejects.toThrow(/never changed/);
    }
    expect(await h.base.hseEvent.findUniqueOrThrow({ where: { id: sibling.id } })).toMatchObject({ place: 'Ici', description: expect.any(String) });
    expect(await h.base.hseEvent.findUniqueOrThrow({ where: { id: elsewhere.id } })).toMatchObject({ place: 'Là', description: expect.any(String) });
    expect(await h.base.hseEventVictim.count({ where: { eventId: sibling.id } })).toBe(1);
    // Its victims go with what it says, under the same door only.
    await expect(h.base.hseEventVictim.deleteMany({ where: { eventId: event.id } })).rejects.toThrow(/cancelled hse_event/);
    await h.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${event.id}, true)`;
      await tx.hseEventVictim.deleteMany({ where: { eventId: event.id } });
    });
    const read = (await one(c.safety.token, c.first.id, event.id)).json() as IHseEvent;
    expect(read).toMatchObject({ description: null, place: null, victims: [], reportedByLabel: null, cancelled: { byLabel: null, reason: null } });
  });

  it('goes with the demo when it is reset — its reports, and their victims, before the worksite and the workers', async () => {
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
    const worksite = await h.base.worksite.create({
      data: { organizationId: DEMO_ORGANIZATION_ID, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Démo', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const worker = await h.base.worker.create({ data: { organizationId: DEMO_ORGANIZATION_ID, name: 'Démo' } });
    const demo = await h.base.hseEvent.create({
      data: {
        organizationId: DEMO_ORGANIZATION_ID,
        worksiteId: worksite.id,
        requestId: randomUUID(),
        kind: 'accident',
        severity: 'medical',
        occurredAt: new Date(),
        description: 'Démo',
        victims: { create: [{ workerId: worker.id }] },
      },
    });
    // A version kept, frozen too: it goes with its report.
    await h.base.hseEventVersion.create({
      data: { organizationId: DEMO_ORGANIZATION_ID, worksiteId: worksite.id, eventId: demo.id, version: 1, kind: 'accident', severity: 'first_aid', occurredAt: new Date(), description: 'Démo', victimIds: [worker.id], reason: 'Démo' },
    });
    // Cancelled, frozen: the purge opens it all the same.
    await h.base.hseEvent.updateMany({ where: { organizationId: DEMO_ORGANIZATION_ID }, data: { cancelledAt: new Date() } });

    await reset(h.base);

    expect(await h.base.hseEvent.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
    expect(await h.base.hseEventVictim.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
    expect(await h.base.hseEventVersion.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
  });

  describe('corrected and cancelled (HSE-2)', () => {
    const correct = (token: string, worksiteId: string, eventId: string, payload: object) => send(token, 'PUT', `/worksites/${worksiteId}/hse-events/${eventId}`, payload);
    const cancel = (token: string, worksiteId: string, eventId: string, payload: object) => send(token, 'POST', `/worksites/${worksiteId}/hse-events/${eventId}/cancel`, payload);
    /** The report again, as a correction sends it: the whole of it, why, and the `updatedAt` read. */
    const again = (event: IHseEvent, over: Record<string, unknown> = {}) => ({
      kind: event.kind,
      severity: event.severity ?? undefined,
      occurredAt: event.occurredAt,
      description: event.description,
      victims: event.kind === HseEventKind.ACCIDENT ? (event.victims ?? []).map((victim) => victim.workerId) : undefined,
      reason: 'Gravité revue après la visite médicale',
      updatedAt: event.updatedAt,
      ...over,
    });
    async function aReport() {
      const c = await aCompany();
      const safety = await c.holding(0, [Permission.HSE_MANAGE, Permission.HSE_READ]);
      const hurt = await c.worker('Sami');
      const created = (await report(c.foreman.token, c.first.id, accident([hurt.id], { place: 'PK 2' }))).json() as IHseEvent;
      const event = (await one(safety.token, c.first.id, created.id)).json() as IHseEvent;
      return { c, safety, hurt, event };
    }

    it('keeps what a report said before each correction, readable under hse:read — the reason only there', async () => {
      const { c, safety, hurt, event } = await aReport();
      const other = await c.worker('Karim');
      const corrected = await correct(safety.token, c.first.id, event.id, again(event, { severity: HseSeverity.MEDICAL, place: 'PK 3', victims: [other.id] }));
      expect(corrected.statusCode).toBe(200);
      expect(corrected.json()).toMatchObject({ severity: HseSeverity.MEDICAL, place: 'PK 3', victims: [{ workerId: other.id, name: 'Karim' }], corrections: [{ reason: 'Gravité revue après la visite médicale' }] });
      // Read back over HTTP: the author sees that it changed, never why.
      const mine = (await one(c.foreman.token, c.first.id, event.id)).json() as IHseEvent;
      expect(mine.corrections).toEqual([{ at: expect.any(String), byLabel: expect.any(String), reason: null }]);
      expect(JSON.stringify(mine)).not.toContain('visite médicale');
      // What it said before, by worker id, never by name.
      const kept = await h.base.hseEventVersion.findMany({ where: { eventId: event.id } });
      expect(kept).toEqual([expect.objectContaining({ version: 1, severity: HseSeverity.FIRST_AID, place: 'PK 2', victimIds: [hurt.id], byId: safety.id })]);
      // Corrected twice: the second keeps the first correction's state.
      const read = (await one(safety.token, c.first.id, event.id)).json() as IHseEvent;
      expect((await correct(safety.token, c.first.id, event.id, again(read, { place: 'PK 4', reason: 'Lieu précisé' }))).statusCode).toBe(200);
      expect((await h.base.hseEventVersion.findMany({ where: { eventId: event.id }, orderBy: { version: 'asc' } })).map((v) => [v.version, v.place])).toEqual([[1, 'PK 2'], [2, 'PK 3']]);
      expect((await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } })).version).toBe(3);
    });

    it('gives back a report corrected since, sent again as it was first — another victim’s order or a clock ahead changes nothing — and refuses its correction’s words', async () => {
      const c = await aCompany();
      const safety = await c.holding(0, [Permission.HSE_MANAGE, Permission.HSE_READ]);
      const [sami, karim, ali] = [await c.worker('Sami'), await c.worker('Karim'), await c.worker('Ali')];
      const named = [sami.id, karim.id, ali.id];
      const sent = accident(named, { place: 'PK 2', occurredAt: new Date(Date.now() + 5 * 60_000).toISOString() });
      const { id } = (await report(c.foreman.token, c.first.id, sent)).json() as IHseEvent;
      const resend = (over: Record<string, unknown> = {}) => report(c.foreman.token, c.first.id, { ...sent, ...over });
      for (const victims of [named, [...named].reverse()]) {
        const reply = await resend({ victims });
        expect([reply.statusCode, reply.json().id, reply.json().replayed]).toEqual([200, id, true]);
      }
      // Corrected twice: what it first said is the older of the two versions kept.
      for (const place of ['PK 2+500', 'PK 3']) {
        const read = (await one(safety.token, c.first.id, id)).json() as IHseEvent;
        expect((await correct(safety.token, c.first.id, id, again(read, { place, victims: [ali.id] }))).statusCode).toBe(200);
      }
      // The phone never had its answer: what it sends is still what it said.
      const late = await resend();
      expect([late.statusCode, late.json().id, late.json().place]).toEqual([200, id, 'PK 3']);
      const corrected = await resend({ place: 'PK 3', victims: [ali.id] });
      expect([corrected.statusCode, fields(corrected.json())]).toEqual([409, [`requestId:${HSE_ERRORS.requestIdTaken}`]]);
      expect(await count(c.organizationId)).toBe(1);
    });

    it('takes a reason as plain text, over lines: a control or a text-direction character is a 400, the report unchanged', async () => {
      const c = await aCompany();
      const event = (await report(c.foreman.token, c.first.id, nearMiss())).json() as IHseEventCreated;
      const both = await c.holding(0, [Permission.HSE_READ, Permission.HSE_MANAGE]);
      for (const hidden of ['\u0000', '\u0007', '\u202E', '\u2066', '\u200F', '\u2028']) {
        const reason = `Câble${hidden} à nu`;
        for (const refused of [await correct(both.token, c.first.id, event.id, again(event, { place: 'PK 4', reason })), await cancel(both.token, c.first.id, event.id, { reason })]) {
          expect(refused.statusCode, JSON.stringify(hidden)).toBe(400);
          expect(refused.body).toContain('reason');
        }
      }
      const read = (await send(both.token, 'GET', `/worksites/${c.first.id}/hse-events/${event.id}`)).json() as IHseEvent;
      expect(read).toMatchObject({ corrections: [], cancelled: null, updatedAt: event.updatedAt });
      const corrected = await correct(both.token, c.first.id, event.id, again(event, { place: 'PK 4', reason: 'Lieu revu\navec le chef' }));
      expect(corrected.json()).toMatchObject({ corrections: [{ reason: 'Lieu revu\navec le chef' }] });
      expect((await cancel(both.token, c.first.id, event.id, { reason: 'Doublon\ndu matin' })).json()).toMatchObject({ cancelled: { reason: 'Doublon\ndu matin' } });
    });

    it('checks the right, then the report, then why, then what it says, then the version read and the victims', async () => {
      const { c, safety, event } = await aReport();
      // hse:report is not hse:manage; nor hse:manage on the other worksite.
      expect((await correct(c.foreman.token, c.first.id, event.id, again(event))).statusCode).toBe(403);
      expect((await cancel(c.foreman.token, c.first.id, event.id, { reason: 'Doublon' })).statusCode).toBe(403);
      const elsewhere = await c.holding(2, [Permission.HSE_MANAGE, Permission.HSE_READ], [c.second.id]);
      expect((await correct(elsewhere.token, c.first.id, event.id, again(event))).statusCode).toBe(404);
      // Unknown, of another worksite, of another company: the same 404.
      expect((await correct(safety.token, c.first.id, randomUUID(), again(event))).statusCode).toBe(404);
      const both = await c.holding(0, [Permission.HSE_MANAGE, Permission.HSE_READ], [c.first.id, c.second.id]);
      expect((await correct(both.token, c.second.id, event.id, again(event))).statusCode).toBe(404);
      const b = await aCompany();
      const theirs = await b.holding(0, [Permission.HSE_MANAGE, Permission.HSE_READ]);
      expect((await correct(theirs.token, b.first.id, event.id, again(event))).statusCode).toBe(404);
      expect((await cancel(theirs.token, b.first.id, event.id, { reason: 'Doublon' })).statusCode).toBe(404);
      // Why: something, within reasonMax — the contract's own codes.
      expect(fields((await correct(both.token, c.first.id, event.id, again(event, { reason: '   ' }))).json())).toEqual([`reason:${HSE_ERRORS.reasonRequired}`]);
      const long = await correct(both.token, c.first.id, event.id, again(event, { reason: 'x'.repeat(HSE_LIMITS.reasonMax + 1) }));
      expect(long.json()).toMatchObject({ errors: [{ field: 'reason', code: HSE_ERRORS.reasonTooLong, params: { max: HSE_LIMITS.reasonMax } }] });
      expect(fields((await cancel(both.token, c.first.id, event.id, { reason: '' })).json())).toEqual([`reason:${HSE_ERRORS.cancelNeedsReason}`]);
      // What it says: the rules of a report.
      expect(fields((await correct(both.token, c.first.id, event.id, again(event, { severity: undefined }))).json())).toEqual([`severity:${HSE_ERRORS.severityRequired}`]);
      // A victim not held on the worksite: refused, nothing written.
      const away = await c.worker('Nour', c.second.id);
      expect(fields((await correct(both.token, c.first.id, event.id, again(event, { victims: [away.id] }))).json())).toEqual([`victims:${HSE_ERRORS.victimNotOnWorksite}`]);
      expect(await h.base.hseEventVersion.count({ where: { eventId: event.id } })).toBe(0);
      // The version read: changed since, 409.
      expect((await correct(both.token, c.first.id, event.id, again(event))).statusCode).toBe(200);
      const stale = await correct(both.token, c.first.id, event.id, again(event, { reason: 'Encore' }));
      expect(stale.statusCode).toBe(409);
      expect(fields(stale.json())).toEqual([`updatedAt:${HSE_ERRORS.stale}`]);
      expect(await h.base.hseEventVersion.count({ where: { eventId: event.id } })).toBe(1);
    });

    it('keeps a victim gone from the worksite, or deleted, through a correction; one added must be there, one taken off too to come back', async () => {
      const c = await aCompany();
      const [gone, deleted, here, away] = [await c.worker('Sami'), await c.worker('Nour'), await c.worker('Ali'), await c.worker('Hedi', c.second.id)];
      const safety = await c.holding(2, [Permission.HSE_MANAGE, Permission.HSE_READ]);
      let event = (await report(c.foreman.token, c.first.id, accident([gone.id, deleted.id]))).json() as IHseEvent;
      const assignment = await h.base.worksiteWorker.findFirstOrThrow({ where: { workerId: gone.id, worksiteId: c.first.id } });
      expect((await send(c.manager.token, 'DELETE', `/worksite-workers/${assignment.id}`)).statusCode).toBe(204);
      await h.base.worksiteWorker.deleteMany({ where: { workerId: deleted.id } });
      await h.base.worker.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });
      const full = async () => (await one(safety.token, c.first.id, event.id)).json() as IHseEvent;
      const named = async () => (await full()).victims!.map((victim) => victim.name);
      const refused = async (victims: string[]) => {
        const reply = await correct(safety.token, c.first.id, event.id, again(event, { victims }));
        expect(reply.statusCode).toBe(400);
        expect(fields(reply.json())).toEqual([`victims:${HSE_ERRORS.victimNotOnWorksite}`]);
      };

      event = await full();
      // The place alone changes: both stay named.
      expect((await correct(safety.token, c.first.id, event.id, again(event, { place: 'PK 4', victims: [gone.id, deleted.id] }))).statusCode).toBe(200);
      event = await full();
      expect(event.place).toBe('PK 4');
      expect(await named()).toEqual(['Nour', 'Sami']);
      // Beside them, one of another worksite: refused, nothing written.
      await refused([gone.id, deleted.id, away.id]);
      expect(await named()).toEqual(['Nour', 'Sami']);
      // One of this worksite joins them; the one gone is taken off.
      expect((await correct(safety.token, c.first.id, event.id, again(event, { victims: [deleted.id, here.id] }))).statusCode).toBe(200);
      event = await full();
      expect(await named()).toEqual(['Ali', 'Nour']);
      // Taken off: no more named before, so to come back it must be there.
      await refused([deleted.id, here.id, gone.id]);
      expect(await named()).toEqual(['Ali', 'Nour']);
    });

    it('refuses, when added, one gone from the worksite — even named in another report of it', async () => {
      const c = await aCompany();
      const [gone, here] = [await c.worker('Sami'), await c.worker('Ali')];
      const safety = await c.holding(2, [Permission.HSE_MANAGE, Permission.HSE_READ]);
      const naming = (await report(c.foreman.token, c.first.id, accident([gone.id]))).json() as IHseEvent;
      const other = (await report(c.foreman.token, c.first.id, accident([here.id]))).json() as IHseEvent;
      await h.base.worksiteWorker.deleteMany({ where: { workerId: gone.id } });
      const read = async (id: string) => (await one(safety.token, c.first.id, id)).json() as IHseEvent;

      const refused = await correct(safety.token, c.first.id, other.id, again(await read(other.id), { victims: [here.id, gone.id] }));
      expect(refused.statusCode).toBe(400);
      expect(fields(refused.json())).toEqual([`victims:${HSE_ERRORS.victimNotOnWorksite}`]);
      expect((await read(other.id)).victims).toEqual([{ workerId: here.id, name: 'Ali' }]);
      expect((await read(naming.id)).victims).toEqual([{ workerId: gone.id, name: 'Sami' }]);
    });

    it('writes one of two corrections sent at once on the same `updatedAt`: the other is 409, one version kept', async () => {
      const { c, safety, event } = await aReport();
      let read = (await one(safety.token, c.first.id, event.id)).json() as IHseEvent;
      for (let round = 1; round <= ROUNDS; round += 1) {
        const places = [`PK ${round}.1`, `PK ${round}.2`];
        const replies = (await atOnce(places.map((place) => () => correct(safety.token, c.first.id, event.id, again(read, { place }))))).map((settled) => {
          if (settled.status === 'rejected') {
            throw settled.reason;
          }
          return settled.value;
        });
        expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 409]);
        expect(fields(replies.find((reply) => reply.statusCode === 409)!.json())).toEqual([`updatedAt:${HSE_ERRORS.stale}`]);
        read = (await one(safety.token, c.first.id, event.id)).json() as IHseEvent;
        expect(read.place).toBe(places[replies.findIndex((reply) => reply.statusCode === 200)]);
        expect(read.corrections).toHaveLength(round);
        expect(await h.base.hseEventVersion.count({ where: { eventId: event.id } })).toBe(round);
      }
    });

    it('answers 404 for a report of another worksite before any 400 or 409 — correcting or cancelling, unknown alike (X/Y)', async () => {
      const { c, event } = await aReport();
      // hse:manage on both worksites: only the report's own worksite reaches it.
      const both = await c.holding(0, [Permission.HSE_MANAGE, Permission.HSE_READ], [c.first.id, c.second.id]);
      const badReason = again(event, { reason: '   ' });
      const badReport = again(event, { severity: undefined });
      const stale = again(event, { updatedAt: new Date(Date.parse(event.updatedAt) - 1000).toISOString() });
      for (const [worksiteId, eventId] of [[c.second.id, event.id], [c.first.id, randomUUID()]] as const) {
        for (const payload of [again(event), badReason, badReport, stale]) {
          expect((await correct(both.token, worksiteId, eventId, payload)).statusCode).toBe(404);
        }
        for (const payload of [{ reason: 'Doublon' }, { reason: '' }, { reason: 'x'.repeat(HSE_LIMITS.reasonMax + 1) }]) {
          expect((await cancel(both.token, worksiteId, eventId, payload)).statusCode).toBe(404);
        }
      }
      // The same, on its own worksite: what each says.
      expect(fields((await correct(both.token, c.first.id, event.id, badReason)).json())).toEqual([`reason:${HSE_ERRORS.reasonRequired}`]);
      expect((await correct(both.token, c.first.id, event.id, stale)).statusCode).toBe(409);
      const long = await cancel(both.token, c.first.id, event.id, { reason: 'x'.repeat(HSE_LIMITS.reasonMax + 1) });
      expect(long.json()).toMatchObject({ errors: [{ field: 'reason', code: HSE_ERRORS.reasonTooLong, params: { max: HSE_LIMITS.reasonMax } }] });
      expect((await cancel(both.token, c.first.id, event.id, { reason: 'Doublon' })).statusCode).toBe(200);
      // Cancelled: a second time is 409 on its worksite, 404 from the other one.
      expect((await cancel(both.token, c.first.id, event.id, { reason: 'Encore' })).statusCode).toBe(409);
      expect((await cancel(both.token, c.second.id, event.id, { reason: 'Encore' })).statusCode).toBe(404);
      expect((await cancel(both.token, c.second.id, event.id, { reason: '' })).statusCode).toBe(404);
      // Nothing written by any of it but the one cancelling.
      expect(await h.base.hseEventVersion.count({ where: { eventId: event.id } })).toBe(0);
    });

    it('corrects against the clock of its reporting: a report made ten days ago is not too old to correct', async () => {
      const { c, safety } = await aReport();
      const reportedAt = new Date(Date.now() - 10 * 86_400_000);
      const old = await h.base.hseEvent.create({
        data: { organizationId: c.organizationId, worksiteId: c.first.id, requestId: randomUUID(), kind: 'near_miss', occurredAt: new Date(reportedAt.getTime() - 3_600_000), reportedAt, description: 'Câble à nu' },
      });
      const event = (await one(safety.token, c.first.id, old.id)).json() as IHseEvent;
      const corrected = await correct(safety.token, c.first.id, old.id, again(event, { description: 'Câble à nu près du coffret' }));
      expect(corrected.statusCode).toBe(200);
      expect((await one(safety.token, c.first.id, old.id)).json()).toMatchObject({ description: 'Câble à nu près du coffret', occurredAt: event.occurredAt });
    });

    it('cancels once, with why: kept, frozen — corrected no more, cancelled no more', async () => {
      const { c, safety, event } = await aReport();
      const cancelled = await cancel(safety.token, c.first.id, event.id, { reason: 'Doublon de la déclaration du matin' });
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toMatchObject({ id: event.id, cancelled: { reason: 'Doublon de la déclaration du matin' } });
      const mine = (await one(c.foreman.token, c.first.id, event.id)).json() as IHseEvent;
      expect(mine.cancelled).toEqual({ at: expect.any(String), byLabel: expect.any(String), reason: null });
      expect((await cancel(safety.token, c.first.id, event.id, { reason: 'Encore' })).statusCode).toBe(409);
      const read = (await one(safety.token, c.first.id, event.id)).json() as IHseEvent;
      expect((await correct(safety.token, c.first.id, event.id, again(read))).statusCode).toBe(409);
    });

    it('asks hse:read with hse:manage, on the report’s worksite: a profile saved before the two went together is refused, and nothing is added to it', async () => {
      const { c, safety, event } = await aReport();
      const both = [Permission.HSE_MANAGE, Permission.HSE_READ];
      // Manage alone; read alone; and manage with a report's own right.
      for (const [index, held] of [[3, [Permission.HSE_MANAGE]], [4, [Permission.HSE_READ]], [2, [Permission.HSE_MANAGE, Permission.HSE_REPORT]]] as const) {
        const { token } = await c.holding(index, [...held]);
        for (const refused of [await correct(token, c.first.id, event.id, again(event)), await cancel(token, c.first.id, event.id, { reason: 'Doublon' })]) {
          expect([held, refused.statusCode]).toEqual([held, 403]);
        }
      }
      expect((await one(safety.token, c.first.id, event.id)).json()).toMatchObject({ cancelled: null, corrections: [] });
      // Managing here and reading on the other worksite: two halves make no whole.
      const halves = await c.holding(2, [Permission.HSE_MANAGE]);
      const reads = await h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.HSE_READ] } });
      await h.base.userAccess.create({
        data: { organizationId: c.organizationId, userId: halves.id, profileId: reads.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.second.id }] } },
      });
      h.access.changed();
      expect((await send(halves.token, 'GET', `/worksites/${c.second.id}/hse-events`)).statusCode).toBe(200);
      expect((await correct(halves.token, c.first.id, event.id, again(event))).statusCode).toBe(403);
      expect((await cancel(halves.token, c.first.id, event.id, { reason: 'Doublon' })).statusCode).toBe(403);
      expect((await one(safety.token, c.first.id, event.id)).json()).toMatchObject({ cancelled: null, corrections: [] });
      // Both, held on another worksite only: the report's is out of reach.
      const elsewhere = await c.holding(2, both, [c.second.id]);
      expect((await cancel(elsewhere.token, c.first.id, event.id, { reason: 'Doublon' })).statusCode).toBe(404);
    });

    it('takes no change of what a report says without its version kept before, in the same transaction', async () => {
      const { c, hurt, event } = await aReport();
      const keep = (tx: Prisma.TransactionClient, over: Record<string, unknown> = {}) =>
        tx.hseEventVersion.create({
          data: { organizationId: c.organizationId, worksiteId: c.first.id, eventId: event.id, version: 1, kind: 'accident', severity: 'first_aid', occurredAt: new Date(event.occurredAt), place: 'PK 2', description: event.description, victimIds: [hurt.id], reason: 'Essai', ...over },
        });
      const bump = (tx: Prisma.TransactionClient, data: Record<string, unknown> = { place: 'PK 9', version: 2 }) => tx.hseEvent.update({ where: { id: event.id }, data });
      // A direct UPDATE, with no version: refused.
      await expect(h.base.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "place" = 'PK 9' WHERE "id" = '${event.id}'::uuid`)).rejects.toThrow(/its version kept before/);
      await expect(h.base.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "version" = 2 WHERE "id" = '${event.id}'::uuid`)).rejects.toThrow(/its version kept before/);
      // Kept, but the number not the next; or what it keeps not what it said.
      await expect(h.base.$transaction(async (tx) => { await keep(tx); await bump(tx, { place: 'PK 9' }); })).rejects.toThrow(/its version kept before/);
      await expect(h.base.$transaction(async (tx) => { await keep(tx, { place: 'Ailleurs' }); await bump(tx); })).rejects.toThrow(/its version kept before/);
      await expect(h.base.$transaction(async (tx) => { await keep(tx, { victimIds: [] }); await bump(tx); })).rejects.toThrow(/its version kept before/);
      // Kept in a transaction before, then reused: refused. The version is never taken away, so it stays.
      await h.base.$transaction(async (tx) => { await keep(tx); });
      await expect(h.base.$transaction(async (tx) => { await bump(tx); })).rejects.toThrow(/its version kept before/);
      expect(await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({ place: 'PK 2', version: 1 });
      // Cancelling is no change of what it says: its columns are its trace.
      await h.base.hseEvent.update({ where: { id: event.id }, data: { cancelledAt: new Date(), cancelReason: 'Doublon' } });
    });

    it('changes a report’s victims only in the transaction that made it, or with its correction — never after a change of updated_at alone, nor after its author erased, in SQL', async () => {
      const { c, hurt, event } = await aReport();
      const other = await c.worker('Karim');
      const add = (tx: Prisma.TransactionClient) =>
        tx.$executeRawUnsafe(
          `INSERT INTO "public"."hse_event_victims" ("event_id", "worker_id", "organization_id", "worksite_id") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
          event.id,
          other.id,
          c.organizationId,
          c.first.id,
        );
      const remove = (tx: Prisma.TransactionClient) => tx.$executeRawUnsafe(`DELETE FROM "public"."hse_event_victims" WHERE "event_id" = $1::uuid AND "worker_id" = $2::uuid`, event.id, hurt.id);
      const touch = (tx: Prisma.TransactionClient) => tx.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "updated_at" = "updated_at" + interval '1 second' WHERE "id" = $1::uuid`, event.id);
      const erase = (tx: Prisma.TransactionClient) => tx.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "reported_by_id" = NULL WHERE "id" = $1::uuid`, event.id);
      // updated_at alone, outside a cancelling or the end of keeping: no change of a report.
      await expect(h.base.$transaction(async (tx) => { await touch(tx); })).rejects.toThrow(/hse_event/);
      for (const victims of [add, remove]) {
        await expect(h.base.$transaction(async (tx) => { await touch(tx); await victims(tx); })).rejects.toThrow(/hse_event/);
        // The author erased — an exception of its own — opens nothing of the victims.
        await expect(h.base.$transaction(async (tx) => { await erase(tx); await victims(tx); })).rejects.toThrow(/change only with its correction/);
      }
      expect(await h.base.hseEventVictim.findMany({ where: { eventId: event.id }, select: { workerId: true } })).toEqual([{ workerId: hurt.id }]);
      // The control: the author erased alone passes; still the victims stay.
      await h.base.$transaction(async (tx) => { await erase(tx); });
      await expect(h.base.$transaction(async (tx) => { await add(tx); })).rejects.toThrow(/change only with its correction/);
      expect(await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({ reportedById: null, version: 1 });
    });

    it('never moves a report nor changes its author, even with its version kept — each identity column, in SQL', async () => {
      const { c, event } = await aReport();
      const other = await aCompany();
      /** A correction as the trigger wants it — the version kept, in the same transaction — changing `set` too. */
      const correctWith = (set: string) =>
        h.base.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(
            `INSERT INTO "public"."hse_event_versions" ("id", "organization_id", "worksite_id", "event_id", "version", "kind", "severity", "occurred_at", "task_id", "place", "description", "immediate_actions", "victim_ids", "reason")
             SELECT gen_random_uuid(), e."organization_id", e."worksite_id", e."id", e."version", e."kind", e."severity", e."occurred_at", e."task_id", e."place", e."description", e."immediate_actions", "public"."hse_event_victim_ids"(e."id"), 'Revue'
             FROM "public"."hse_events" e WHERE e."id" = $1::uuid`,
            event.id,
          );
          await tx.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "version" = "version" + 1, "description" = "description" || '.', ${set} WHERE "id" = $1::uuid`, event.id);
        });
      // The control: a correction of what it says passes.
      await correctWith(`"place" = 'PK 3'`);
      const identity = [
        `"id" = gen_random_uuid()`,
        `"organization_id" = '${other.organizationId}'::uuid`,
        `"worksite_id" = '${c.second.id}'::uuid`,
        `"request_id" = gen_random_uuid()`,
        `"reported_at" = "reported_at" - interval '1 hour'`,
        `"reported_by_id" = '${c.accounts[0]!.id}'::uuid`,
      ];
      for (const set of identity) {
        await expect(correctWith(set), set).rejects.toThrow(/identity of a hse_event never changes/);
      }
      // Its author erased: the one change of identity it takes, alone.
      await h.base.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "reported_by_id" = NULL WHERE "id" = $1::uuid`, event.id);
      const kept = await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } });
      expect(kept).toMatchObject({ worksiteId: c.first.id, organizationId: c.organizationId, reportedById: null, version: 2, place: 'PK 3' });
    });

    it('freezes each version — its author erased aside — and lets it go with its report’s end of keeping or the demo only', async () => {
      const { c, safety, event } = await aReport();
      expect((await correct(safety.token, c.first.id, event.id, again(event))).statusCode).toBe(200);
      const where = { eventId: event.id };
      await expect(h.base.hseEventVersion.updateMany({ where, data: { reason: 'Autre' } })).rejects.toThrow(/never changed/);
      await expect(h.base.hseEventVersion.updateMany({ where, data: { byId: null, reason: 'Autre' } })).rejects.toThrow(/never changed/);
      await expect(h.base.hseEventVersion.deleteMany({ where })).rejects.toThrow(/never deleted/);
      // The account erased: its name goes, the version stays.
      await h.base.hseEventVersion.updateMany({ where, data: { byId: null } });
      expect(await h.base.hseEventVersion.count({ where: { ...where, byId: null } })).toBe(1);
      // Another report's door opens nothing of this one.
      const otherEvent = (await report(c.foreman.token, c.first.id, nearMiss())).json() as IHseEvent;
      await expect(
        h.base.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${otherEvent.id}, true)`;
          await tx.hseEventVersion.deleteMany({ where });
        }),
      ).rejects.toThrow(/never deleted/);
      await h.base.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${event.id}, true)`;
        await tx.hseEventVersion.deleteMany({ where });
      });
      expect(await h.base.hseEventVersion.count({ where })).toBe(0);
    });

    it('compares a row’s transaction on the low 32 bits of the full id, past 2^32 too', async () => {
      const probe = async (xmin: string, full: bigint) => (await h.base.$queryRaw<{ v: boolean }[]>`SELECT "public"."xid_is_transaction"(${xmin}::xid, ${full}::bigint) AS v`)[0]!.v;
      const epoch = 4_294_967_296n;
      expect(await probe('5', epoch * 3n + 5n)).toBe(true);
      expect(await probe('5', epoch * 3n + 6n)).toBe(false);
      expect(await probe('4294967295', epoch * 2n - 1n)).toBe(true);
      expect(await probe('0', epoch * 7n)).toBe(true);
      // The current transaction, as Prisma runs one: what it writes is its own.
      const own = await h.base.$transaction(async (tx) => {
        await tx.$executeRaw`CREATE TEMP TABLE IF NOT EXISTS xid_probe (n int) ON COMMIT DROP`;
        await tx.$executeRaw`INSERT INTO xid_probe VALUES (1)`;
        return (await tx.$queryRaw<{ v: boolean }[]>`SELECT "public"."written_in_this_transaction"(xmin) AS v FROM xid_probe`)[0]!.v;
      });
      expect(own).toBe(true);
    });
  });

  describe('photos (HSE-3)', () => {
    const BOUNDARY = 'hse-photo-boundary';
    /** Multipart as a phone sends it: `kind` first, then one `file`. */
    const upload = (token: string, worksiteId: string, bytes: Buffer, kind = 'hse_photo', name = 'photo.jpg') =>
      app.inject({
        method: 'POST',
        url: `/worksites/${worksiteId}/files`,
        headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
        payload: Buffer.concat([
          Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="kind"\r\n\r\n${kind}\r\n`),
          Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n`),
          bytes,
          Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
        ]),
      });
    const MARK = 'SENTINEL-GPS-HSE';
    /** A real JPEG, as a phone writes it: a make and a position in its EXIF. */
    const photo = () =>
      sharp({ create: { width: 24, height: 16, channels: 3, background: { r: 200, g: 60, b: 40 } } })
        .withExif({ IFD0: { Make: MARK }, IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' } })
        .jpeg()
        .toBuffer();
    const link = (token: string, worksiteId: string, eventId: string, fileId: string) => send(token, 'GET', `/worksites/${worksiteId}/hse-events/${eventId}/photos/${fileId}`);
    const correct = (token: string, worksiteId: string, eventId: string, payload: object) => send(token, 'PUT', `/worksites/${worksiteId}/hse-events/${eventId}`, payload);
    async function aCrew() {
      const c = await aCompany();
      // Sends photos: hse:report and file:upload on the first worksite only; worksite:read and file:upload on the second.
      const sender = await c.holding(1, [Permission.HSE_REPORT, Permission.FILE_UPLOAD]);
      const both = await h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.FILE_UPLOAD] } });
      await h.base.userAccess.create({ data: { organizationId: c.organizationId, userId: sender.id, profileId: both.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.second.id }] } } });
      h.access.changed();
      const safety = await c.holding(0, [Permission.HSE_READ, Permission.HSE_REPORT, Permission.HSE_MANAGE, Permission.FILE_UPLOAD]);
      const sent = async (token = sender.token, worksiteId = c.first.id) => {
        const reply = await upload(token, worksiteId, await photo());
        expect(reply.statusCode, reply.body).toBe(201);
        return (reply.json() as IStoredFile).id;
      };
      return { c, sender: { ...sender, token: await c.token(sender.id) }, safety, sent };
    }

    it('attaches photos in their order — hse:read sees them, the author their count — and serves each under hse:read only, never stored', async () => {
      const { c, sender, safety, sent } = await aCrew();
      const hurt = await c.worker('Sami');
      const [one, two] = [await sent(), await sent()];
      const created = await report(sender.token, c.first.id, accident([hurt.id], { photoIds: [two, one] }));
      expect(created.statusCode).toBe(201);
      const event = created.json() as IHseEvent;
      expect(event).toMatchObject({ photos: null, photoCount: 2 });
      expect((await one_(sender.token, event.id)).json()).toMatchObject({ photos: null, photoCount: 2 });
      expect((await one_(safety.token, event.id)).json()).toMatchObject({ photos: [{ id: two }, { id: one }], photoCount: 2 });
      // The link: hse:read, private, short-lived.
      const served = await link(safety.token, c.first.id, event.id, one);
      expect(served.statusCode).toBe(200);
      expect(served.headers['cache-control']).toBe('no-store');
      const body = served.json() as IHsePhotoLink;
      expect(body).toEqual({ id: one, url: expect.stringContaining('/files/raw?'), expiresAt: expect.any(String) });
      expect(new Date(body.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(storage.urlTtlSeconds * 1000);
      // Without hse:read: the author, a plain reader — refused.
      expect((await link(sender.token, c.first.id, event.id, one)).statusCode).toBe(403);
      expect((await link(c.reader.token, c.first.id, event.id, one)).statusCode).toBe(403);
      // Of another report, unknown, another worksite's, another company's: the same 404.
      const plain = (await report(sender.token, c.first.id, nearMiss())).json() as IHseEvent;
      expect((await link(safety.token, c.first.id, plain.id, one)).statusCode).toBe(404);
      expect((await link(safety.token, c.first.id, event.id, randomUUID())).statusCode).toBe(404);
      const b = await aCompany();
      const theirs = await b.holding(0, [Permission.HSE_READ]);
      expect((await link(theirs.token, b.first.id, event.id, one)).statusCode).toBe(404);
      // Never through the files' own route, attached or not.
      const loose = await sent();
      for (const fileId of [one, loose]) {
        expect((await send(safety.token, 'GET', `/files/${fileId}`)).statusCode).toBe(404);
      }
    });

    it('gives the same report back to two sends at once that both wait for its photo — and refuses the photo to another report', async () => {
      const { c, sender, sent } = await aCrew();
      const photoId = await sent();
      const body = nearMiss({ photoIds: [photoId] });
      const waiting = async () => {
        const [row] = await h.base.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`;
        return row?.n ?? 0;
      };
      // The photo's file held until both are past the key and wait for it.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const holding = h.base.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "public"."files" WHERE "id" = ${photoId}::uuid FOR UPDATE`;
          await gate;
        },
        { timeout: 20_000 },
      );
      const both = Promise.all([report(sender.token, c.first.id, body), report(sender.token, c.first.id, body)]);
      await vi.waitFor(async () => expect(await waiting()).toBe(2), { timeout: 10_000 }).finally(() => release());
      await holding;
      const replies = await both;
      expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 201]);
      expect(new Set(replies.map((reply) => (reply.json() as IHseEvent).id)).size).toBe(1);
      expect(await count(c.organizationId)).toBe(1);
      const another = await report(sender.token, c.first.id, nearMiss({ photoIds: [photoId] }));
      expect([another.statusCode, fields(another.json())]).toEqual([400, [`photoIds:${HSE_ERRORS.invalid}`]]);
    });

    it('takes a photo’s real type and strips its position — whatever its name says', async () => {
      const { c, sender } = await aCrew();
      const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
      expect((await upload(sender.token, c.first.id, pdf, 'hse_photo', 'blessure.jpg')).statusCode).toBe(400);
      const bytes = await photo();
      expect(bytes.includes(Buffer.from(MARK))).toBe(true);
      const sentFile = (await upload(sender.token, c.first.id, bytes)).json() as IStoredFile;
      const stored = await h.base.storedFile.findUniqueOrThrow({ where: { id: sentFile.id } });
      const kept = readFileSync(join(storage.local.directory, stored.storageKey));
      expect(kept.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      expect(kept.includes(Buffer.from(MARK))).toBe(false);
      expect(kept.includes(Buffer.from('Exif'))).toBe(false);
      expect(stored.originalName).toBe('photo.jpg');
      expect(stored.storageKey).toBe(`org/${c.organizationId}/worksites/${c.first.id}/${sentFile.id}.jpg`);
    });

    it('takes a safety photo on a worksite where the sender has hse:report — not on another, nothing stored', async () => {
      const { c, sender } = await aCrew();
      const before = await h.base.storedFile.count({ where: { worksiteId: c.second.id } });
      const refused = await upload(sender.token, c.second.id, await photo());
      expect(refused.statusCode).toBe(403);
      expect(await h.base.storedFile.count({ where: { worksiteId: c.second.id } })).toBe(before);
      // The same account may send there what its rights there allow.
      expect((await upload(sender.token, c.second.id, await photo(), 'site_photo')).statusCode).toBe(201);
    });

    it('refuses a photo not the sender’s, of another worksite or kind, unknown, attached already — writing nothing', async () => {
      const { c, sender, safety, sent } = await aCrew();
      const mine = await sent();
      const othersPhoto = await sent(safety.token);
      const elsewhere = await h.base.storedFile.create({ data: { organizationId: c.organizationId, worksiteId: c.second.id, kind: 'hse_photo', storageKey: `org/${c.organizationId}/worksites/${c.second.id}/${randomUUID()}.jpg`, contentType: 'image/jpeg', size: 1, originalName: 'x.jpg', uploadedById: sender.id } });
      const sitePhoto = ((await upload(sender.token, c.first.id, await photo(), 'site_photo')).json() as IStoredFile).id;
      const b = await aCompany();
      const theirs = await b.holding(1, [Permission.HSE_REPORT, Permission.FILE_UPLOAD]);
      const foreign = ((await upload(theirs.token, b.first.id, await photo())).json() as IStoredFile).id;
      const before = await count(c.organizationId);
      for (const photoIds of [[othersPhoto], [elsewhere.id], [sitePhoto], [randomUUID()], [foreign], [mine, mine]]) {
        const refused = await report(sender.token, c.first.id, nearMiss({ photoIds }));
        expect(refused.statusCode, JSON.stringify(photoIds)).toBe(400);
        expect(fields(refused.json())).toEqual([`photoIds:${HSE_ERRORS.invalid}`]);
      }
      expect(await count(c.organizationId)).toBe(before);
      // Attached once, never twice.
      expect((await report(sender.token, c.first.id, nearMiss({ photoIds: [mine] }))).statusCode).toBe(201);
      expect(fields((await report(sender.token, c.first.id, nearMiss({ photoIds: [mine] }))).json())).toEqual([`photoIds:${HSE_ERRORS.invalid}`]);
    });

    it('takes back the same photos with a correction, or more in any order — never one fewer — and keeps what it had in each version', async () => {
      const { c, sender, safety, sent } = await aCrew();
      const first = await sent();
      const created = (await report(sender.token, c.first.id, nearMiss({ photoIds: [first] }))).json() as IHseEvent;
      const read = (await one_(safety.token, created.id)).json() as IHseEvent;
      const again = (over: Record<string, unknown>) => ({ kind: read.kind, occurredAt: read.occurredAt, description: read.description, reason: 'Photo ajoutée', updatedAt: read.updatedAt, ...over });
      const added = await sent(safety.token);
      // One taken away: its own code, whatever else is sent (#672).
      expect(fields((await correct(safety.token, c.first.id, created.id, again({ photoIds: [] }))).json())).toEqual([`photoIds:${HSE_ERRORS.photoRemoved}`]);
      expect(fields((await correct(safety.token, c.first.id, created.id, again({ photoIds: [added] }))).json())).toEqual([`photoIds:${HSE_ERRORS.photoRemoved}`]);
      // A photo of another company: refused.
      const b = await aCompany();
      const theirs = await b.holding(1, [Permission.HSE_REPORT, Permission.FILE_UPLOAD]);
      const foreign = ((await upload(theirs.token, b.first.id, await photo())).json() as IStoredFile).id;
      expect(fields((await correct(safety.token, c.first.id, created.id, again({ photoIds: [first, foreign] }))).json())).toEqual([`photoIds:${HSE_ERRORS.invalid}`]);
      // The same set sent back, as the web does: taken, nothing added.
      const same = await correct(safety.token, c.first.id, created.id, again({ photoIds: [first], reason: 'Lieu précisé', place: 'PK 1' }));
      expect(same.statusCode).toBe(200);
      const reread = same.json() as IHseEvent;
      expect(reread.photos).toEqual([{ id: first }]);
      const again2 = (over: Record<string, unknown>) => again({ updatedAt: reread.updatedAt, ...over });
      // The sender's photo, added by another: refused — the manager adds their own.
      const notMine = await sent();
      expect(fields((await correct(safety.token, c.first.id, created.id, again2({ photoIds: [first, notMine] }))).json())).toEqual([`photoIds:${HSE_ERRORS.invalid}`]);
      // Added, in any order: after the report's own.
      const done = await correct(safety.token, c.first.id, created.id, again2({ photoIds: [added, first] }));
      expect(done.statusCode).toBe(200);
      expect((done.json() as IHseEvent).photos).toEqual([{ id: first }, { id: added }]);
      expect((await h.base.hseEventVersion.findMany({ where: { eventId: created.id }, orderBy: { version: 'asc' } })).map((v) => v.photoIds)).toEqual([[first], [first]]);
    });

    it('holds the photos in the database: added with their report only, never taken away but at its end of keeping — then served to nobody', async () => {
      const { c, sender, safety, sent } = await aCrew();
      const [kept, loose] = [await sent(), await sent()];
      const event = (await report(sender.token, c.first.id, nearMiss({ photoIds: [kept] }))).json() as IHseEvent;
      const row = (fileId: string, position: number, eventId = event.id) => ({ fileId, eventId, organizationId: c.organizationId, worksiteId: c.first.id, position });
      await expect(h.base.hseEventPhoto.create({ data: row(loose, 1) })).rejects.toThrow(/only with its writing/);
      await expect(h.base.hseEventPhoto.deleteMany({ where: { eventId: event.id } })).rejects.toThrow(/never taken away/);
      await expect(h.base.hseEventPhoto.updateMany({ where: { eventId: event.id }, data: { position: 3 } })).rejects.toThrow(/never changed/);
      // Of another kind, even with its report: refused.
      const site = await h.base.storedFile.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, kind: 'site_photo', storageKey: `org/${c.organizationId}/worksites/${c.first.id}/${randomUUID()}.jpg`, contentType: 'image/jpeg', size: 1, originalName: 'x.jpg', uploadedById: sender.id } });
      await expect(
        h.base.hseEvent.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, requestId: randomUUID(), kind: 'near_miss', occurredAt: new Date(), description: 'x', photos: { create: [{ fileId: site.id, position: 0 }] } } }),
      ).rejects.toThrow(/kind hse_photo/);
      // Corrected with a version that forgets a photo: refused — the version keeps them all.
      const bump = (photoIds: string[]) =>
        h.base.$transaction(async (tx) => {
          await tx.hseEventVersion.create({
            data: { organizationId: c.organizationId, worksiteId: c.first.id, eventId: event.id, version: 1, kind: 'near_miss', occurredAt: new Date(event.occurredAt), description: event.description, victimIds: [], photoIds, reason: 'Essai' },
          });
          await tx.hseEvent.update({ where: { id: event.id }, data: { place: 'PK 9', version: 2 } });
          throw new Error('rolled back');
        });
      await expect(bump([])).rejects.toThrow(/its version kept before/);
      await expect(bump([kept])).rejects.toThrow(/rolled back/);
      // A file held by a report is not removed.
      await expect(h.base.storedFile.delete({ where: { id: kept } })).rejects.toThrow(/fk_hse_event_photos_files|Foreign key/);
      // Cancelled: frozen, photos kept.
      await h.base.hseEvent.update({ where: { id: event.id }, data: { cancelledAt: new Date(), cancelReason: 'Doublon' } });
      expect((await link(safety.token, c.first.id, event.id, kept)).statusCode).toBe(200);
      // Another report's door opens nothing of this one.
      const other = (await report(sender.token, c.first.id, nearMiss({ photoIds: [loose] }))).json() as IHseEvent;
      await expect(
        h.base.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${other.id}, true)`;
          await tx.hseEventPhoto.deleteMany({ where: { eventId: event.id } });
        }),
      ).rejects.toThrow(/never taken away/);
      // Its own end of keeping: its photos go — and the link answers as for none.
      await h.base.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${event.id}, true)`;
        await tx.hseEventPhoto.deleteMany({ where: { eventId: event.id } });
      });
      expect((await link(safety.token, c.first.id, event.id, kept)).statusCode).toBe(404);
      expect((await link(safety.token, c.first.id, other.id, loose)).statusCode).toBe(200);
      expect(await h.base.hseEventPhoto.count({ where: { eventId: other.id } })).toBe(1);
    });

    it('adds no photo to a report after its author erased in the same transaction — its photos come with its writing only, in SQL', async () => {
      const { c, sender, sent } = await aCrew();
      const [kept, loose] = [await sent(), await sent()];
      const event = (await report(sender.token, c.first.id, nearMiss({ photoIds: [kept] }))).json() as IHseEvent;
      const erase = (tx: Prisma.TransactionClient) => tx.$executeRawUnsafe(`UPDATE "public"."hse_events" SET "reported_by_id" = NULL WHERE "id" = $1::uuid`, event.id);
      const add = (tx: Prisma.TransactionClient) => tx.hseEventPhoto.create({ data: { fileId: loose, eventId: event.id, organizationId: c.organizationId, worksiteId: c.first.id, position: 1 } });
      await expect(h.base.$transaction(async (tx) => { await erase(tx); await add(tx); })).rejects.toThrow(/only with its writing/);
      // The control: the author erased alone passes; the photos stay as they were.
      await h.base.$transaction(async (tx) => { await erase(tx); });
      expect(await h.base.hseEventPhoto.findMany({ where: { eventId: event.id }, select: { fileId: true } })).toEqual([{ fileId: kept }]);
      expect(await h.base.hseEvent.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({ reportedById: null, version: 1 });
    });

    it('reads a list of 50 reports with their photos in as many queries as a list of one', async () => {
      // Each read the database is asked, counted as it is asked: a query log arrives later, and lands in the wrong count.
      let queries = 0;
      const base = new PrismaClient();
      const counted = base.$extends({
        query: {
          $allOperations({ args, query }) {
            queries += 1;
            return query(args);
          },
        },
      });
      const tenantCounted = buildTenantPrismaClient(counted as unknown as PrismaClient, h.tenant, { enabled: true });
      const handler = new GetHseEventsHandler(new HseRepository(tenantCounted), new PrismaAccountDirectory(new IdentityPrismaService(tenantCounted, h.tenant)));
      const { c, sender } = await aCrew();
      const hurt = await c.worker('Sami');
      const seed = async (n: number) => {
        for (let i = 0; i < n; i += 1) {
          const file = await h.base.storedFile.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, kind: 'hse_photo', storageKey: `org/${c.organizationId}/worksites/${c.first.id}/${randomUUID()}.jpg`, contentType: 'image/jpeg', size: 1, originalName: 'x.jpg', uploadedById: sender.id } });
          await h.base.hseEvent.create({
            data: { organizationId: c.organizationId, worksiteId: c.first.id, requestId: randomUUID(), kind: 'accident', severity: 'first_aid', occurredAt: new Date(), description: 'x', reportedById: sender.id, victims: { create: [{ workerId: hurt.id }] }, photos: { create: [{ fileId: file.id, position: 0 }] } },
          });
        }
      };
      const reader = await c.holding(0, [Permission.HSE_READ]);
      const safetyGrant = await h.as(c.organizationId, () => h.access.grantFor(reader.id));
      const read = async () => {
        queries = 0;
        const items = await h.as(c.organizationId, () => handler.execute(new GetHseEventsQuery({ id: 'reader', external: false, grant: safetyGrant }, c.first.id)));
        return { items, queries };
      };
      await seed(1);
      const one = await read();
      await seed(49);
      const fifty = await read();
      expect(one.items).toHaveLength(1);
      expect(fifty.items).toHaveLength(50);
      expect(fifty.items.every((item) => item.photos?.length === 1)).toBe(true);
      expect(one.queries).toBeGreaterThan(0);
      expect(fifty.queries).toBe(one.queries);
      await base.$disconnect();
    });
  });

  describe('whom an accident may name: GET …/hse-events/team', () => {
    const team = (token: string, worksiteId: string, date?: string) => send(token, 'GET', `/worksites/${worksiteId}/hse-events/team${date === undefined ? '' : `?date=${date}`}`);
    const today = () => siteToday(new Date());
    const daysBack = (n: number) => siteToday(new Date(Date.now() - n * DAY));

    it('lists the workers assigned as it is read, by name, { workerId, name } only — the very ones a report may name', async () => {
      const c = await aCompany();
      const [karim, ali] = [await c.worker('Karim'), await c.worker('Ali')];
      const gone = await c.worker('Nour');
      await h.base.worker.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
      const left = await c.worker('Sana');
      await h.base.worksiteWorker.deleteMany({ where: { workerId: left.id } });
      await c.worker('Moez', c.second.id);
      const reply = await team(c.foreman.token, c.first.id, today());
      expect(reply.statusCode).toBe(200);
      expect(reply.headers['cache-control']).toBe('no-store');
      const members = reply.json() as IHseTeamMember[];
      expect(members).toEqual([{ workerId: ali.id, name: 'Ali' }, { workerId: karim.id, name: 'Karim' }]);
      for (const member of members) {
        expect(Object.keys(member).sort()).toEqual(['name', 'workerId']);
      }
      // The same source as the writing: each listed is taken, each left out refused.
      expect((await report(c.foreman.token, c.first.id, accident(members.map((m) => m.workerId)))).statusCode).toBe(201);
      for (const out of [gone.id, left.id]) {
        expect(fields((await report(c.foreman.token, c.first.id, accident([out]))).json())).toEqual([`victims:${HSE_ERRORS.victimNotOnWorksite}`]);
      }
      // The day bounds the asking only: a week back, the same team.
      expect((await team(c.foreman.token, c.first.id, daysBack(HSE_LIMITS.occurredDaysMax))).json()).toEqual(members);
    });

    it('tells two of the same name apart by their trade — no one else’s is said, and none goes into the report', async () => {
      const c = await aCompany();
      const [mason, welder] = [await c.worker('Ali', c.first.id, 'Maçon'), await c.worker('ali ', c.first.id, 'Soudeur')];
      const amel = await c.worker('Amel', c.first.id, 'Grutière');
      await c.worker('Amel', c.second.id, 'Coffreuse');
      const read = async () => new Map(((await team(c.foreman.token, c.first.id, today())).json() as IHseTeamMember[]).map((member) => [member.workerId, member]));
      const apart = await read();
      expect(apart.size).toBe(3);
      expect([apart.get(mason.id), apart.get(welder.id), apart.get(amel.id)]).toEqual([
        { workerId: mason.id, name: 'Ali', qualification: 'Maçon' },
        { workerId: welder.id, name: 'ali ', qualification: 'Soudeur' },
        { workerId: amel.id, name: 'Amel' },
      ]);
      await h.base.worker.update({ where: { id: welder.id }, data: { qualification: 'MAÇON' } });
      expect((await read()).get(mason.id)).toEqual({ workerId: mason.id, name: 'Ali', qualification: 'Maçon', alike: true });
      const sent = await report(c.foreman.token, c.first.id, accident([mason.id]));
      expect(sent.statusCode).toBe(201);
      const kept = await one(c.safety.token, c.first.id, (sent.json() as IHseEvent).id);
      expect((kept.json() as IHseEvent).victims).toEqual([{ workerId: mason.id, name: 'Ali' }]);
    });

    it('answers 404 out of reach, then 403 without hse:report, then 400 on the day', async () => {
      const c = await aCompany();
      await c.worker('Karim');
      // A: another company's worksite, an unknown one — 404, the day not even read.
      const b = await aCompany();
      expect((await team(c.foreman.token, b.first.id, 'x')).statusCode).toBe(404);
      expect((await team(c.foreman.token, randomUUID(), 'x')).statusCode).toBe(404);
      // X/Y: hse:report on the first, worksite:read alone on the second — 403 there, the day not read.
      const account = c.accounts[2]!;
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      const profile = (permissions: Permission[]) => h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      for (const [permissions, worksiteId] of [[[Permission.WORKSITE_READ, Permission.HSE_REPORT], c.first.id], [[Permission.WORKSITE_READ], c.second.id]] as const) {
        const held = await profile([...permissions]);
        await h.base.userAccess.create({ data: { organizationId: c.organizationId, userId: account.id, profileId: held.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId }] } } });
      }
      h.access.changed();
      const xy = await c.token(account.id);
      expect((await team(xy, c.first.id, today())).statusCode).toBe(200);
      expect((await team(xy, c.second.id, 'x')).statusCode).toBe(403);
      // hse:read is not hse:report; a plain reader neither.
      expect((await team(c.safety.token, c.first.id, today())).statusCode).toBe(403);
      expect((await team(c.reader.token, c.first.id, today())).statusCode).toBe(403);
      // The day: missing, no day, out of range.
      for (const date of [undefined, '', '2026-02-30', 'demain']) {
        const refused = await team(c.foreman.token, c.first.id, date);
        expect(refused.statusCode).toBe(400);
        expect(fields(refused.json())).toEqual([`date:${HSE_ERRORS.invalid}`]);
      }
      for (const date of [daysBack(HSE_LIMITS.occurredDaysMax + 1), siteToday(new Date(Date.now() + DAY))]) {
        const refused = await team(c.foreman.token, c.first.id, date);
        expect(refused.json()).toMatchObject({ errors: [{ field: 'date', code: HSE_ERRORS.reportDateOutOfRange, params: { max: HSE_LIMITS.occurredDaysMax } }] });
      }
    });

    it('refuses an outside party, whatever its profile holds', async () => {
      const c = await aCompany();
      await c.worker('Karim');
      const account = await h.as(c.organizationId, () =>
        h.users.save(
          User.create({
            id: randomUUID(),
            organizationId: c.organizationId,
            email: `${randomUUID().slice(0, 8)}@moe.int.test`,
            passwordHash: 'scrypt$test',
            firstName: 'Nadia',
            lastName: 'Gharbi',
            role: UserRole.WORKER,
            active: true,
            joinedAt: new Date(),
            externalRole: ExternalRole.ENGINEER,
          }),
        ),
      );
      const profile = await h.base.accessProfile.create({ data: { organizationId: c.organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, Permission.HSE_REPORT] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({ data: { organizationId: c.organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId: c.organizationId, worksiteId: c.first.id }] } } });
      h.access.changed();
      const refused = await team(await c.token(account.id), c.first.id, today());
      expect(refused.statusCode).toBe(403);
      expect(refused.body).not.toContain('Karim');
    });
  });
});
