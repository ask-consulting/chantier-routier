import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExternalRole, HSE_ERRORS, HSE_LIMITS, Permission, siteToday, UserRole, type IActivityPage, type ISafetyTalk, type ISafetyTalkCreated, type ISafetyTalkPage, type ISafetyTalkSheetLink } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { HSE_HANDLERS } from '../../src/app/hse/application/hse.handlers';
import { SAFETY_TALK_HANDLERS } from '../../src/app/hse/application/safety-talk.handlers';
import { HSE_PORT } from '../../src/app/hse/domain/hse.port';
import { SAFETY_TALK_PORT } from '../../src/app/hse/domain/safety-talk.port';
import { HseRepository } from '../../src/app/hse/infrastructure/hse.repository';
import { SafetyTalkRepository } from '../../src/app/hse/infrastructure/safety-talk.repository';
import { HseController } from '../../src/app/hse/presentation/hse.controller';
import { SafetyTalkController } from '../../src/app/hse/presentation/safety-talk.controller';
import { storageConfigFrom } from '../../src/config/storage.config';
import { FileStoreService } from '../../src/app/files/application/file-store.service';
import { GetFileLinkHandler } from '../../src/app/files/application/file.handlers';
import { BLOB_STORE, FILE_REPOSITORY, FILE_STORE } from '../../src/app/files/domain/file.ports';
import { LocalBlobStore } from '../../src/app/files/infrastructure/blob-stores';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { FilesController } from '../../src/app/files/presentation/files.controller';
import { DetachWorksiteWorkerHandler } from '../../src/app/planning/application/task-team.handlers';
import { TASK_TEAM_PORT } from '../../src/app/planning/domain/ports/task-team.port';
import { TaskTeamRepository } from '../../src/app/planning/infrastructure/repositories/task-team.repository';
import { TaskTeamController } from '../../src/app/planning/presentation/controllers/task-team.controller';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { User } from '../../src/identity/domain/entities/user.entity';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-safety-talks-spec-5e19';
const ISSUER = 'chantia-identity';
type Refusal = { errors: { field: string; code: string; params?: unknown }[] };
const fields = (body: unknown) => (body as Refusal).errors.map((error) => `${error.field}:${error.code}`);
const day = (back: number) => siteToday(new Date(Date.now() - back * 86_400_000));

/** The safety talks of a worksite through HTTP (docs/36 §3): the real guards, repository and directory. */
describe('the safety talks of a worksite, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const storage = storageConfigFrom({ FILE_STORAGE_DRIVER: 'local', FILE_STORAGE_LOCAL_DIR: mkdtempSync(join(tmpdir(), 'talk-sheets-')) } as NodeJS.ProcessEnv);
  const identity = () => new IdentityPrismaService(h.prisma, h.tenant);

  beforeAll(async () => {
    @Module({
      imports: [CqrsModule, ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER }, storage })] }), JwtModule.register({})],
      controllers: [HseController, SafetyTalkController, ActivityController, TaskTeamController, FilesController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: HSE_PORT, useValue: new HseRepository(h.prisma) },
        { provide: SAFETY_TALK_PORT, useValue: new SafetyTalkRepository(h.prisma) },
        { provide: FILE_REPOSITORY, useValue: new FileRepository(h.prisma) },
        { provide: BLOB_STORE, useValue: new LocalBlobStore(storage.local) },
        { provide: FILE_STORE, useClass: FileStoreService },
        GetFileLinkHandler,
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(identity()) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(identity()) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...HSE_HANDLERS,
        ...SAFETY_TALK_HANDLERS,
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(h.prisma) },
        GetWorksiteActivityHandler,
        { provide: TASK_TEAM_PORT, useValue: new TaskTeamRepository(h.prisma) },
        DetachWorksiteWorkerHandler,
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

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const giving = async (userId: string, permissions: Permission[], worksiteIds = [first.id]) => {
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId } });
      await h.base.userAccess.create({ data: { organizationId, userId, profileId: profile.id, allWorksites: false, worksites: { create: worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) } } });
      h.access.changed();
      return { id: userId, token: await jwt.signAsync({ sub: userId, org: organizationId, role: UserRole.WORKER, email: `${userId}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 }) };
    };
    const holding = (index: number, permissions: Permission[], worksiteIds?: string[]) => giving(accounts[index]!.id, permissions, worksiteIds);
    const foreman = await holding(1, [Permission.HSE_REPORT], [first.id, second.id]);
    const other = await holding(2, [Permission.HSE_REPORT, Permission.TIMESHEET_READ]);
    const safety = await holding(3, [Permission.HSE_READ]);
    const reader = await holding(4, [Permission.TIMESHEET_READ]);
    const manager = await holding(0, [Permission.WORKSITE_MANAGE]);
    const worker = async (name: string, worksiteId = first.id) => {
      const one = await h.base.worker.create({ data: { organizationId, name } });
      const link = await h.base.worksiteWorker.create({ data: { organizationId, worksiteId, workerId: one.id, payMode: 'day', rate: 40_000n } });
      return { id: one.id, linkId: link.id };
    };
    const photo = (uploadedById: string, over: object = {}) =>
      h.base.storedFile.create({ data: { organizationId, worksiteId: first.id, kind: 'hse_photo', storageKey: `k/${randomUUID()}`, contentType: 'image/jpeg', size: 1, originalName: 'f.jpg', uploadedById, ...over } });
    return { organizationId, first, second, foreman, other, safety, reader, manager, worker, photo, giving };
  }

  const send = (token: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const hold = (token: string, worksiteId: string, payload: object) => send(token, 'POST', `/worksites/${worksiteId}/safety-talks`, payload);
  const page = (token: string, worksiteId: string, query = '') => send(token, 'GET', `/worksites/${worksiteId}/safety-talks${query}`);
  const items = async (token: string, worksiteId: string) => ((await page(token, worksiteId)).json() as ISafetyTalkPage).items;
  const talk = (participants: string[], over: object = {}) => ({ requestId: randomUUID(), date: day(0), topic: { code: 'heat' }, participants, ...over });
  const count = (organizationId: string) => h.base.safetyTalk.count({ where: { organizationId } });

  it('keeps a talk, read back by whoever led it without the names, and with them under hse:read', async () => {
    const c = await aCompany();
    const [sami, ali] = [await c.worker('Sami Ben Ali'), await c.worker('Ali Trabelsi')];
    const sheet = await c.photo(c.foreman.id);
    const kept = await hold(c.foreman.token, c.first.id, talk([sami.id, ali.id], { topic: { text: 'Le vent' }, notes: 'Rappel\nfait', photoId: sheet.id, date: day(HSE_LIMITS.talkDaysMax) }));
    expect(kept.statusCode, kept.body).toBe(201);
    const made = kept.json() as ISafetyTalkCreated;
    expect(made).toMatchObject({ worksiteId: c.first.id, date: day(HSE_LIMITS.talkDaysMax), topic: { text: 'Le vent' }, participants: null, participantCount: 2, notes: 'Rappel\nfait', replayed: false });
    expect(made.ledByLabel).toEqual(expect.any(String));
    expect(await items(c.foreman.token, c.first.id)).toMatchObject([{ id: made.id, participants: null, participantCount: 2 }]);
    const [full] = await items(c.safety.token, c.first.id);
    expect(full!.participants).toEqual([{ workerId: ali.id, name: 'Ali Trabelsi' }, { workerId: sami.id, name: 'Sami Ben Ali' }]);
    // Its signed sheet is kept: that there is one is said under hse:read only, its file to nobody here.
    expect([full!.hasSheet, 'hasSheet' in made, 'hasSheet' in (await items(c.foreman.token, c.first.id))[0]!]).toEqual([true, false, false]);
    expect((await h.base.safetyTalk.findUniqueOrThrow({ where: { id: made.id } })).photoFileId).toBe(sheet.id);
    expect(JSON.stringify([made, full])).not.toContain(sheet.id);
    // Nothing is written to the roll call.
    expect(await h.base.timesheet.count({ where: { organizationId: c.organizationId } })).toBe(0);
  });

  it('shows all talks under hse:read, one’s own under hse:report, and nothing without either', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const mine = (await hold(c.foreman.token, c.first.id, talk([sami.id], { date: day(1) }))).json() as ISafetyTalk;
    const theirs = (await hold(c.other.token, c.first.id, talk([sami.id]))).json() as ISafetyTalkCreated;
    // timesheet:read names them to who led it.
    expect(theirs.participants).toEqual([{ workerId: sami.id, name: 'Sami' }]);
    // And again when read: the names, not whether a sheet is kept.
    const [read] = await items(c.other.token, c.first.id);
    expect([read!.participants, 'hasSheet' in read!]).toEqual([[{ workerId: sami.id, name: 'Sami' }], false]);
    expect((await items(c.safety.token, c.first.id)).map((one) => one.id)).toEqual([theirs.id, mine.id]);
    expect((await items(c.foreman.token, c.first.id)).map((one) => one.id)).toEqual([mine.id]);
    expect((await items(c.other.token, c.first.id)).map((one) => one.id)).toEqual([theirs.id]);
    expect((await page(c.reader.token, c.first.id)).statusCode).toBe(403);
    expect((await hold(c.reader.token, c.first.id, talk([sami.id]))).statusCode).toBe(403);
    expect((await hold(c.safety.token, c.first.id, talk([sami.id]))).statusCode).toBe(403);
    expect(await items(c.foreman.token, c.second.id)).toEqual([]);
  });

  it('refuses an outside party, even holding the safety rights on the worksite', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const account = await h.as(c.organizationId, () =>
      h.users.save(User.create({ id: randomUUID(), organizationId: c.organizationId, email: `${randomUUID().slice(0, 8)}@moe.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole: ExternalRole.ENGINEER })),
    );
    const outside = await c.giving(account.id, [Permission.HSE_REPORT, Permission.HSE_READ]);
    expect((await hold(outside.token, c.first.id, talk([sami.id]))).statusCode).toBe(403);
    expect((await page(outside.token, c.first.id)).statusCode).toBe(403);
    expect(await count(c.organizationId)).toBe(0);
    const sheet = await c.photo(c.foreman.id);
    const held = (await hold(c.foreman.token, c.first.id, talk([sami.id], { photoId: sheet.id }))).json() as ISafetyTalkCreated;
    expect((await send(outside.token, 'GET', `/worksites/${c.first.id}/safety-talks/${held.id}/sheet`)).statusCode).toBe(403);
  });

  it('never reaches another company’s worksite, workers, photos or keys', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const [sami, karim] = [await a.worker('Sami'), await b.worker('Karim')];
    const sent = talk([karim.id]);
    expect((await hold(b.foreman.token, b.first.id, sent)).statusCode).toBe(201);
    const real = await hold(a.foreman.token, b.first.id, talk([sami.id]));
    const madeUp = await hold(a.foreman.token, randomUUID(), talk([sami.id]));
    expect([real.statusCode, madeUp.statusCode]).toEqual([404, 404]);
    expect((await page(a.safety.token, b.first.id)).statusCode).toBe(404);
    const foreign = await hold(a.foreman.token, a.first.id, talk([sami.id, karim.id]));
    const unknown = await hold(a.foreman.token, a.first.id, talk([sami.id, randomUUID()]));
    expect(foreign.statusCode).toBe(400);
    expect(fields(foreign.json())).toEqual([`participants:${HSE_ERRORS.participantNotOnWorksite}`]);
    expect(fields(unknown.json())).toEqual(fields(foreign.json()));
    const theirPhoto = await hold(a.foreman.token, a.first.id, talk([sami.id], { photoId: (await b.photo(b.foreman.id)).id }));
    expect(fields(theirPhoto.json())).toEqual([`photoId:${HSE_ERRORS.invalid}`]);
    // The same key in two companies: each its own.
    expect((await hold(a.foreman.token, a.first.id, talk([sami.id], { requestId: sent.requestId }))).statusCode).toBe(201);
    expect([await count(a.organizationId), await count(b.organizationId)]).toEqual([1, 1]);
  });

  it('takes only workers on this worksite at the writing — not another site’s, nor a deleted one', async () => {
    const c = await aCompany();
    const [here, elsewhere, gone] = [await c.worker('Sami'), await c.worker('Nour', c.second.id), await c.worker('Parti')];
    await h.base.worker.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    for (const id of [elsewhere.id, gone.id]) {
      const refused = await hold(c.foreman.token, c.first.id, talk([here.id, id]));
      expect(refused.statusCode).toBe(400);
      expect(fields(refused.json())).toEqual([`participants:${HSE_ERRORS.participantNotOnWorksite}`]);
    }
    expect(await count(c.organizationId)).toBe(0);
  });

  it('keeps a talk whole when a participant leaves the team after it', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const made = (await hold(c.foreman.token, c.first.id, talk([sami.id]))).json() as ISafetyTalk;
    expect((await send(c.manager.token, 'DELETE', `/worksite-workers/${sami.linkId}`)).statusCode).toBe(204);
    expect(await items(c.safety.token, c.first.id)).toMatchObject([{ id: made.id, participants: [{ workerId: sami.id, name: 'Sami' }] }]);
  });

  it('gives the same talk back under its key, before any rule — twice at once too — and 409 for another', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const sent = talk([sami.id]);
    const both = await Promise.all([hold(c.foreman.token, c.first.id, sent), hold(c.foreman.token, c.first.id, sent)]);
    expect(both.map((one) => one.statusCode).sort()).toEqual([200, 201]);
    const ids = both.map((one) => (one.json() as ISafetyTalk).id);
    expect(new Set(ids).size).toBe(1);
    // Sent again once its participant left the worksite: the talk kept.
    expect((await h.base.worksiteWorker.deleteMany({ where: { workerId: sami.id } })).count).toBe(1);
    const late = await hold(c.foreman.token, c.first.id, sent);
    expect(late.statusCode).toBe(200);
    expect(late.json()).toMatchObject({ id: ids[0], replayed: true, date: day(0) });
    const changed = await Promise.all([{ date: day(1) }, { topic: { code: 'ppe' } }, { notes: 'Rappel' }, { participants: [randomUUID()] }].map((over) => hold(c.foreman.token, c.first.id, { ...sent, ...over })));
    for (const refused of [await hold(c.other.token, c.first.id, sent), await hold(c.foreman.token, c.second.id, sent), ...changed]) {
      expect(refused.statusCode).toBe(409);
      expect(fields(refused.json())).toEqual([`requestId:${HSE_ERRORS.requestIdTaken}`]);
      expect(refused.body).not.toContain(ids[0]);
    }
    expect(await count(c.organizationId)).toBe(1);
    expect(await h.base.activityEvent.count({ where: { organizationId: c.organizationId, kind: 'safety_talk.held' } })).toBe(1);
  });

  it('refuses what a talk must say, and writes nothing', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const refused = async (over: object) => {
      const reply = await hold(c.foreman.token, c.first.id, { ...talk([sami.id]), ...over });
      expect(reply.statusCode, reply.body).toBe(400);
      return (reply.json() as Refusal).errors;
    };
    const mirror = String.fromCharCode(0x202e);
    for (const date of [day(-1), day(HSE_LIMITS.talkDaysMax + 1)]) {
      expect(await refused({ date })).toMatchObject([{ field: 'date', code: HSE_ERRORS.talkDateOutOfRange, params: { max: HSE_LIMITS.talkDaysMax } }]);
    }
    for (const date of ['2026-02-30', '2026-12-11T10:00:00Z', undefined]) {
      expect(await refused({ date })).toMatchObject([{ field: 'date' }]);
    }
    for (const topic of [{}, { code: 'heat', text: 'x' }, { code: 'football' }, { text: '  ' }, { text: `a${mirror}b` }, { text: 'x'.repeat(HSE_LIMITS.talkTopicTextMax + 1) }, { code: 'heat', extra: 1 }, 'heat', null, undefined, [{ code: 'heat' }]]) {
      expect((await refused({ topic })).map((one) => one.field.split('.')[0]), JSON.stringify(topic)).toEqual(['topic']);
    }
    for (const participants of [[], [sami.id, sami.id], ['x'], undefined, Array.from({ length: HSE_LIMITS.talkParticipantsMax + 1 }, () => randomUUID())]) {
      expect(await refused({ participants })).toMatchObject([{ field: 'participants' }]);
    }
    expect(await refused({ notes: `a${mirror}b` })).toMatchObject([{ field: 'notes' }]);
    expect(await refused({ notes: 'x'.repeat(HSE_LIMITS.talkNotesMax + 1) })).toMatchObject([{ field: 'notes' }]);
    expect(await count(c.organizationId)).toBe(0);
  });

  it('takes a sheet only its sender’s, of this worksite and kind, on no report nor talk already', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const keep = (photoId: string) => hold(c.foreman.token, c.first.id, talk([sami.id], { photoId }));
    const used = await c.photo(c.foreman.id);
    expect((await keep(used.id)).statusCode).toBe(201);
    const onReport = await c.photo(c.foreman.id);
    const report = (photoIds: string[]) => send(c.foreman.token, 'POST', `/worksites/${c.first.id}/hse-events`, { requestId: randomUUID(), kind: 'near_miss', occurredAt: new Date(Date.now() - 60_000).toISOString(), description: 'Une pelle recule', photoIds });
    expect((await report([onReport.id])).statusCode).toBe(201);
    for (const photoId of [used.id, onReport.id, (await c.photo(c.other.id)).id, (await c.photo(c.foreman.id, { worksiteId: c.second.id })).id, (await c.photo(c.foreman.id, { kind: 'plan' })).id, randomUUID()]) {
      const refused = await keep(photoId);
      expect(refused.statusCode, refused.body).toBe(400);
      expect(fields(refused.json())).toEqual([`photoId:${HSE_ERRORS.invalid}`]);
    }
    // And a report does not take a talk's sheet.
    const refused = await report([used.id]);
    expect(refused.statusCode).toBe(400);
    expect(fields(refused.json())).toEqual([`photoIds:${HSE_ERRORS.invalid}`]);
    expect(await count(c.organizationId)).toBe(1);
  });

  it('serves a talk’s signed sheet under hse:read only, for a few minutes, never stored — and as a talk with none once emptied', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const sheet = await c.photo(c.foreman.id);
    const held = (await hold(c.foreman.token, c.first.id, talk([sami.id], { photoId: sheet.id }))).json() as ISafetyTalkCreated;
    const bare = (await hold(c.foreman.token, c.first.id, talk([sami.id]))).json() as ISafetyTalkCreated;
    const read = (token: string, worksiteId: string, talkId: string) => send(token, 'GET', `/worksites/${worksiteId}/safety-talks/${talkId}/sheet`);
    const served = await read(c.safety.token, c.first.id, held.id);
    expect(served.statusCode, served.body).toBe(200);
    expect(served.headers['cache-control']).toBe('no-store');
    const link = served.json() as ISafetyTalkSheetLink;
    expect(link).toEqual({ id: sheet.id, url: expect.stringContaining('/files/raw?'), expiresAt: expect.any(String) });
    expect(new Date(link.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(storage.urlTtlSeconds * 1000);
    expect(Object.fromEntries((await items(c.safety.token, c.first.id)).map((one) => [one.id, one.hasSheet]))).toEqual({ [held.id]: true, [bare.id]: false });

    // Who led it, and who reads the roll call: not theirs to see.
    for (const token of [c.foreman.token, c.other.token, c.reader.token]) {
      expect((await read(token, c.first.id, held.id)).statusCode).toBe(403);
    }
    // hse:read on both worksites: the talk is the first's only.
    const both = await c.giving(c.safety.id, [Permission.HSE_READ], [c.first.id, c.second.id]);
    const b = await aCompany();
    for (const [token, worksiteId, talkId] of [[both.token, c.second.id, held.id], [both.token, c.first.id, bare.id], [both.token, c.first.id, randomUUID()], [b.safety.token, b.first.id, held.id], [b.safety.token, c.first.id, held.id]] as const) {
      const refused = await read(token, worksiteId, talkId);
      expect(refused.statusCode).toBe(404);
      expect(refused.body).not.toContain(sheet.id);
    }
    // Never through the files' own route.
    expect((await send(both.token, 'GET', `/files/${sheet.id}`)).statusCode).toBe(404);

    await h.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('chantia.anonymise_safety_talk', ${held.id}, true)`;
      await tx.$executeRaw`UPDATE "public"."safety_talks" SET "topic_text" = NULL, "notes" = NULL, "photo_file_id" = NULL WHERE "id" = ${held.id}::uuid`;
    });
    expect((await read(both.token, c.first.id, held.id)).statusCode).toBe(404);
    expect((await items(both.token, c.first.id)).map((one) => one.hasSheet)).toEqual([false, false]);
  });

  it('pages by day, making, then id, losing nothing of a day a page ends in', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    const at = new Date('2026-12-10T08:00:00.123Z');
    const write = (heldOn: string, createdAt: Date) =>
      h.base.safetyTalk.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, requestId: randomUUID(), heldOn: new Date(`${heldOn}T00:00:00Z`), topicCode: 'ppe', ledById: c.foreman.id, createdAt, participants: { create: [{ workerId: sami.id }] } } });
    // Three made at the same instant on one day, one later on that day, one the day before made last.
    const same = [await write('2026-12-10', at), await write('2026-12-10', at), await write('2026-12-10', at)].map((one) => one.id).sort().reverse();
    const later = await write('2026-12-10', new Date(at.getTime() + 1));
    const before = await write('2026-12-09', new Date(at.getTime() + 60_000));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const reply = await page(c.safety.token, c.first.id, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(reply.statusCode).toBe(200);
      const read = reply.json() as ISafetyTalkPage;
      seen.push(...read.items.map((one) => one.id));
      cursor = read.nextCursor;
    } while (cursor && seen.length < 20);
    expect(seen).toEqual([later.id, ...same, before.id]);
    for (const query of ['?limit=0', `?limit=${HSE_LIMITS.talkPageMax + 1}`, '?limit=x']) {
      expect(fields((await page(c.safety.token, c.first.id, query)).json())).toEqual([`limit:${HSE_ERRORS.invalid}`]);
    }
    expect(fields((await page(c.safety.token, c.first.id, '?cursor=nope')).json())).toEqual([`cursor:${HSE_ERRORS.invalid}`]);
  });

  it('tells the feed a talk was held: its topic’s code only, opened under hse:read', async () => {
    const c = await aCompany();
    const sami = await c.worker('Sami');
    await hold(c.foreman.token, c.first.id, talk([sami.id], { topic: { text: 'Le vent' }, notes: 'Rappel' }));
    const feed = async (token: string) => {
      const reply = await send(token, 'GET', `/worksites/${c.first.id}/activity`);
      return { body: reply.body, items: (reply.json() as IActivityPage).items.filter((one) => one.kind === 'safety_talk.held') };
    };
    const [plain, safety] = [await feed(c.reader.token), await feed(c.safety.token)];
    expect(plain.items).toMatchObject([{ params: { topic: 'other' }, subjectId: null }]);
    expect(safety.items).toMatchObject([{ params: { topic: 'other' }, subjectId: expect.any(String) }]);
    expect(plain.body + safety.body).not.toMatch(/Sami|Le vent|Rappel/);
  });
});
