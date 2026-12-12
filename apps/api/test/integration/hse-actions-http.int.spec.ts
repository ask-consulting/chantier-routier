import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ORGANIZATION_ID, ExternalRole, HSE_ERRORS, HSE_LIMITS, Permission, siteToday, UserRole, type IHseEvent, type IHseEventCreated, type IHseOwner } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { HSE_ACTION_HANDLERS } from '../../src/app/hse/application/hse-action.handlers';
import { HSE_HANDLERS } from '../../src/app/hse/application/hse.handlers';
import { HSE_ACTION_PORT } from '../../src/app/hse/domain/hse-action.port';
import { HSE_PORT } from '../../src/app/hse/domain/hse.port';
import { HseActionRepository } from '../../src/app/hse/infrastructure/hse-action.repository';
import { HseRepository } from '../../src/app/hse/infrastructure/hse.repository';
import { HseActionController } from '../../src/app/hse/presentation/hse-action.controller';
import { HseController } from '../../src/app/hse/presentation/hse.controller';
import { FILE_STORE } from '../../src/app/files/domain/file.ports';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { User } from '../../src/identity/domain/entities/user.entity';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-hse-actions-spec-41d9';
const ISSUER = 'chantia-identity';
const BOTH = [Permission.HSE_MANAGE, Permission.HSE_READ];

const codes = (answer: { json: () => unknown }) => (answer.json() as { errors: { field: string; code: string }[] }).errors.map((error) => `${error.field}:${error.code}`);

/** What is decided after a safety report (docs/36 §2.3), through HTTP: the real guards, the real repository through the tenant filter, the real directory. */
describe('the actions and the closing of a safety report, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  const directory = () => new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant));

  beforeAll(async () => {
    @Module({
      imports: [CqrsModule, ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }), JwtModule.register({})],
      // In the module's own order: `owners` is a path before it is a report's id.
      controllers: [HseActionController, HseController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: HSE_PORT, useValue: new HseRepository(h.prisma) },
        { provide: HSE_ACTION_PORT, useValue: new HseActionRepository(h.prisma) },
        { provide: ACCOUNT_NAMES, useFactory: directory },
        { provide: ACCOUNT_DIRECTORY, useFactory: directory },
        { provide: FILE_STORE, useValue: {} },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...HSE_HANDLERS,
        ...HSE_ACTION_HANDLERS,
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

  /** Two worksites; the boss and the chief manage both, the foreman reports on the first, the reader reads it. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const giving = async (id: string, permissions: Permission[], worksiteIds = [first.id], allWorksites = false) => {
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: id } });
      await h.base.userAccess.create({ data: { organizationId, userId: id, profileId: profile.id, allWorksites, worksites: { create: allWorksites ? [] : worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) } } });
      h.access.changed();
      return { id, token: await jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 }) };
    };
    const holding = (index: number, ...given: [Permission[], string[]?, boolean?]) => giving(accounts[index]!.id, ...given);
    /** The client's engineer, with an account and these rights on the first worksite. */
    const outside = async (permissions: Permission[]) => {
      const { id } = await h.as(organizationId, () =>
        h.users.save(User.create({ id: randomUUID(), organizationId, email: `${randomUUID().slice(0, 8)}@moe.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole: ExternalRole.ENGINEER })),
      );
      return giving(id, permissions);
    };
    const boss = await holding(1, BOTH, [first.id, second.id]);
    const chief = await holding(2, BOTH, [first.id, second.id]);
    const foreman = await holding(3, [Permission.HSE_REPORT]);
    const reader = await holding(4, [Permission.HSE_READ]);
    const admin = await holding(0, [Permission.WORKSITE_MANAGE], [], true);
    const report = (over: object = {}) =>
      h.base.hseEvent.create({
        data: { organizationId, worksiteId: first.id, requestId: randomUUID(), kind: 'accident', severity: 'medical', occurredAt: new Date(), description: 'Chute', reportedById: foreman.id, ...over },
      });
    return { organizationId, accounts, first, second, boss, chief, foreman, reader, admin, holding, outside, report };
  }

  const send = (token: string, method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url: `/worksites/${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const at = (worksiteId: string, eventId: string, then = '') => `${worksiteId}/hse-events/${eventId}${then}`;
  const todo = (over: object = {}) => ({ requestId: randomUUID(), text: 'Poser un garde-corps', ...over });
  const read = async (token: string, worksiteId: string, eventId: string) => (await send(token, 'GET', at(worksiteId, eventId))).json() as IHseEvent;

  it('follows an accident to its end: an action added, another withdrawn, the first done — read back each time', async () => {
    const c = await aCompany();
    const event = await c.report();
    const path = at(c.first.id, event.id);
    expect((await read(c.boss.token, c.first.id, event.id)).state).toBe('open');

    const body = todo({ text: ' Poser un garde-corps\nau nord ', ownerId: c.foreman.id, dueOn: siteToday(new Date()) });
    const added = await send(c.boss.token, 'POST', `${path}/actions`, body);
    expect(added.statusCode, added.body).toBe(201);
    const first = (added.json() as IHseEventCreated).actions[0]!;
    expect(added.json()).toMatchObject({ replayed: false, state: 'open', updatedAt: event.updatedAt.toISOString(), actions: [{ text: 'Poser un garde-corps\nau nord', dueOn: siteToday(new Date()), ownerLabel: expect.any(String), doneAt: null, doneByLabel: null, withdrawn: null }] });
    // Never an account's id, the owner's included.
    expect(added.body).not.toContain(c.foreman.id);

    const again = await send(c.boss.token, 'POST', `${path}/actions`, body);
    expect([again.statusCode, (again.json() as IHseEventCreated).replayed, (again.json() as IHseEventCreated).actions.length]).toEqual([200, true, 1]);
    expect(codes(await send(c.boss.token, 'POST', `${path}/actions`, { ...body, text: 'Autre' }))).toEqual([`requestId:${HSE_ERRORS.requestIdTaken}`]);

    const second = ((await send(c.chief.token, 'POST', `${path}/actions`, todo({ text: 'Erreur' }))).json() as IHseEvent).actions[1]!;
    const withdrawn = await send(c.chief.token, 'POST', `${path}/actions/${second.id}/withdraw`, { reason: 'Doublon' });
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    const done = await send(c.boss.token, 'POST', `${path}/actions/${first.id}/done`);
    expect(done.statusCode, done.body).toBe(200);
    expect((await send(c.boss.token, 'POST', `${path}/actions/${first.id}/done`)).statusCode).toBe(200);
    expect(codes(await send(c.chief.token, 'POST', `${path}/actions/${first.id}/done`))).toEqual([`actionId:${HSE_ERRORS.actionAlreadyDone}`]);
    expect(codes(await send(c.boss.token, 'POST', `${path}/actions/${second.id}/done`))).toEqual([`actionId:${HSE_ERRORS.actionWithdrawn}`]);

    const whole = await read(c.reader.token, c.first.id, event.id);
    expect(whole).toMatchObject({ state: 'closed', closing: null, actions: [{ doneAt: expect.any(String), doneByLabel: expect.any(String) }, { text: 'Erreur', doneAt: null, withdrawn: { reason: 'Doublon', byLabel: expect.any(String) } }] });
    // Following it touches nothing a correction sends back.
    expect(whole.updatedAt).toBe(event.updatedAt.toISOString());
    // Its author, without hse:read: how many, for when, by whom — not the office's words.
    const own = await read(c.foreman.token, c.first.id, event.id);
    expect(own.actions.map((one) => [one.text, one.withdrawn?.reason])).toEqual([[null, undefined], [null, null]]);
    expect(JSON.stringify(own)).not.toMatch(/garde-corps|Erreur|Doublon/);
  });

  it('closes an accident with why, an action added later opening it again without losing the closing', async () => {
    const c = await aCompany();
    const event = await c.report();
    const path = at(c.first.id, event.id);
    expect(codes(await send(c.boss.token, 'POST', `${path}/close`, { reason: ' ' }))).toEqual([`reason:${HSE_ERRORS.reasonRequired}`]);
    const closed = await send(c.boss.token, 'POST', `${path}/close`, { reason: 'Rien à faire' });
    expect(closed.statusCode, closed.body).toBe(200);
    expect(closed.json()).toMatchObject({ state: 'closed', closing: { reason: 'Rien à faire', byLabel: expect.any(String) }, updatedAt: event.updatedAt.toISOString() });
    expect((await send(c.boss.token, 'POST', `${path}/close`, { reason: 'Rien à faire' })).statusCode).toBe(200);
    expect(codes(await send(c.chief.token, 'POST', `${path}/close`, { reason: 'Rien à faire' }))).toEqual([`eventId:${HSE_ERRORS.notClosable}`]);

    const added = (await send(c.boss.token, 'POST', `${path}/actions`, todo())).json() as IHseEvent;
    expect(added).toMatchObject({ state: 'open', closing: { reason: 'Rien à faire' } });
    await send(c.boss.token, 'POST', `${path}/actions/${added.actions[0]!.id}/withdraw`, { reason: 'Erreur' });
    expect(await read(c.boss.token, c.first.id, event.id)).toMatchObject({ state: 'closed', closing: { reason: 'Rien à faire' } });
    // The author without hse:read: that it is closed, not why.
    expect((await read(c.foreman.token, c.first.id, event.id)).closing).toMatchObject({ reason: null });
    const near = await c.report({ kind: 'near_miss', severity: null });
    expect(codes(await send(c.boss.token, 'POST', at(c.first.id, near.id, '/close'), { reason: 'x' }))).toEqual([`eventId:${HSE_ERRORS.notClosable}`]);
  });

  it('refuses what is not well said, and anything on a cancelled report', async () => {
    const c = await aCompany();
    const event = await c.report();
    const path = at(c.first.id, event.id);
    const yesterday = siteToday(new Date(Date.now() - 86_400_000));
    for (const [over, said] of [
      [{ text: ' ' }, `text:${HSE_ERRORS.actionTextRequired}`],
      [{ text: 'x'.repeat(HSE_LIMITS.actionTextMax + 1) }, `text:${HSE_ERRORS.invalid}`],
      [{ dueOn: yesterday }, `dueOn:${HSE_ERRORS.dueInPast}`],
      [{ dueOn: '2026-2-1' }, `dueOn:${HSE_ERRORS.invalid}`],
      [{ ownerId: randomUUID() }, `ownerId:${HSE_ERRORS.ownerNotOnWorksite}`],
    ] as const) {
      const refused = await send(c.boss.token, 'POST', `${path}/actions`, todo(over));
      expect([refused.statusCode, codes(refused)]).toEqual([400, [said]]);
    }
    for (const over of [{ doneAt: new Date().toISOString() }, { requestId: 'x' }, { text: 12 }, { text: 'x\u0000' }]) {
      expect((await send(c.boss.token, 'POST', `${path}/actions`, todo(over))).statusCode).toBe(400);
    }
    const action = ((await send(c.boss.token, 'POST', `${path}/actions`, todo())).json() as IHseEvent).actions[0]!;
    await h.base.hseEvent.update({ where: { id: event.id }, data: { cancelledAt: new Date(), cancelReason: 'Doublon' } });
    for (const asked of [send(c.boss.token, 'POST', `${path}/actions`, todo()), send(c.boss.token, 'POST', `${path}/actions/${action.id}/done`), send(c.boss.token, 'POST', `${path}/actions/${action.id}/withdraw`, { reason: 'x' }), send(c.boss.token, 'POST', `${path}/close`, { reason: 'x' })]) {
      const refused = await asked;
      expect([refused.statusCode, codes(refused)]).toEqual([409, [`updatedAt:${HSE_ERRORS.stale}`]]);
    }
    expect(await read(c.boss.token, c.first.id, event.id)).toMatchObject({ state: 'closed', closing: null, actions: [{ doneAt: null, withdrawn: null }] });
  });

  it('names as owners the company’s active accounts on the worksite only, and takes no other', async () => {
    const c = await aCompany();
    const elsewhere = await c.holding(4, [Permission.HSE_READ], [c.second.id]);
    await h.base.user.update({ where: { id: c.chief.id }, data: { active: false } });
    const event = await c.report();
    const answer = await send(c.boss.token, 'GET', `${c.first.id}/hse-events/owners`);
    expect([answer.statusCode, answer.headers['cache-control']]).toEqual([200, 'no-store']);
    const owners = answer.json() as IHseOwner[];
    expect(new Set(owners.map((owner) => owner.id))).toEqual(new Set([c.boss.id, c.foreman.id, c.admin.id]));
    expect(owners.every((owner) => Object.keys(owner).join() === 'id,label' && owner.label !== '')).toBe(true);
    // An outside party on it is no owner, though active and on the worksite.
    const outside = await c.outside([]);
    expect(((await send(c.boss.token, 'GET', `${c.first.id}/hse-events/owners`)).json() as IHseOwner[]).map((owner) => owner.id)).not.toContain(outside.id);
    const b = await aCompany();
    // Of another company, and on all of its worksites.
    expect(owners.map((owner) => owner.id)).not.toContain(b.admin.id);
    for (const ownerId of [elsewhere.id, c.chief.id, outside.id, b.admin.id]) {
      const refused = await send(c.boss.token, 'POST', at(c.first.id, event.id, '/actions'), todo({ ownerId }));
      expect([refused.statusCode, codes(refused)]).toEqual([400, [`ownerId:${HSE_ERRORS.ownerNotOnWorksite}`]]);
    }
    expect(await h.base.hseAction.count({ where: { eventId: event.id } })).toBe(0);
  });

  it('never reaches a report of another worksite or company, an action of another report, nor without both rights', async () => {
    const c = await aCompany();
    const b = await aCompany();
    const event = await c.report();
    const other = await c.report();
    const key = todo();
    const action = ((await send(c.boss.token, 'POST', at(c.first.id, event.id, '/actions'), key)).json() as IHseEvent).actions[0]!;
    const writings = (token: string, worksiteId: string, eventId: string) => [
      () => send(token, 'POST', at(worksiteId, eventId, '/actions'), todo()),
      () => send(token, 'POST', at(worksiteId, eventId, `/actions/${action.id}/done`)),
      () => send(token, 'POST', at(worksiteId, eventId, `/actions/${action.id}/withdraw`), { reason: 'x' }),
      () => send(token, 'POST', at(worksiteId, eventId, '/close'), { reason: 'x' }),
    ];
    const statuses = async (asked: (() => ReturnType<typeof send>)[]) => (await Promise.all(asked.map((ask) => ask()))).map((answer) => answer.statusCode);
    // X/Y, then A/B by either worksite: the same 404.
    const everywhere = await b.holding(1, BOTH, [], true);
    for (const [token, worksiteId] of [[c.boss.token, c.second.id], [everywhere.token, b.first.id], [everywhere.token, c.first.id]] as const) {
      expect(await statuses(writings(token, worksiteId, event.id))).toEqual([404, 404, 404, 404]);
    }
    expect((await send(everywhere.token, 'GET', `${c.first.id}/hse-events/owners`)).statusCode).toBe(404);
    // The action of one report asked on another.
    expect(await statuses(writings(c.boss.token, c.first.id, other.id).slice(1, 3))).toEqual([404, 404]);
    // Its key on another report: taken. In another company: free.
    expect(codes(await send(c.boss.token, 'POST', at(c.first.id, other.id, '/actions'), key))).toEqual([`requestId:${HSE_ERRORS.requestIdTaken}`]);
    expect((await send(b.boss.token, 'POST', at(b.first.id, (await b.report()).id, '/actions'), key)).statusCode).toBe(201);

    const half = await c.holding(2, [Permission.HSE_REPORT, Permission.HSE_READ]);
    for (const token of [c.foreman.token, c.reader.token, half.token]) {
      expect(await statuses([...writings(token, c.first.id, event.id), () => send(token, 'GET', `${c.first.id}/hse-events/owners`)])).toEqual([403, 403, 403, 403, 403]);
    }
    expect(await read(c.boss.token, c.first.id, event.id)).toMatchObject({ closing: null, actions: [{ doneAt: null, withdrawn: null }] });
    expect(await h.base.hseAction.count({ where: { organizationId: c.organizationId } })).toBe(1);
  });

  it('refuses an outside party on every route, though it holds both rights on the worksite', async () => {
    const c = await aCompany();
    const event = await c.report();
    const action = ((await send(c.boss.token, 'POST', at(c.first.id, event.id, '/actions'), todo())).json() as IHseEvent).actions[0]!;
    const { token } = await c.outside(BOTH);
    const path = at(c.first.id, event.id);
    const asked = [
      await send(token, 'GET', `${c.first.id}/hse-events/owners`),
      await send(token, 'POST', `${path}/actions`, todo()),
      await send(token, 'POST', `${path}/actions/${action.id}/done`),
      await send(token, 'POST', `${path}/actions/${action.id}/withdraw`, { reason: 'x' }),
      await send(token, 'POST', `${path}/close`, { reason: 'x' }),
    ];
    expect(asked.map((answer) => answer.statusCode)).toEqual([403, 403, 403, 403, 403]);
    expect(await read(c.boss.token, c.first.id, event.id)).toMatchObject({ closing: null, actions: [{ id: action.id, doneAt: null, withdrawn: null }] });
  });

  it('takes nothing more under a report whose words are kept no more', async () => {
    const c = await aCompany();
    const event = await c.report();
    const path = at(c.first.id, event.id);
    const action = ((await send(c.boss.token, 'POST', `${path}/actions`, todo())).json() as IHseEvent).actions[0]!;
    await h.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${event.id}, true)`;
      await tx.$executeRaw`UPDATE "public"."hse_events" SET "description" = NULL, "place" = NULL, "immediate_actions" = NULL, "cancel_reason" = NULL WHERE "id" = ${event.id}::uuid`;
      await tx.$executeRaw`UPDATE "public"."hse_actions" SET "text" = NULL, "withdraw_reason" = NULL WHERE "event_id" = ${event.id}::uuid`;
    });
    for (const [then, body] of [['/actions', todo()], [`/actions/${action.id}/done`, undefined], [`/actions/${action.id}/withdraw`, { reason: 'x' }], ['/close', { reason: 'x' }]] as const) {
      const refused = await send(c.boss.token, 'POST', `${path}${then}`, body);
      expect([refused.statusCode, codes(refused)]).toEqual([409, [`updatedAt:${HSE_ERRORS.stale}`]]);
    }
    expect((await read(c.boss.token, c.first.id, event.id)).actions).toMatchObject([{ text: null, doneAt: null, withdrawn: null }]);
  });

  it('decides two requests at once under the report’s lock: one key one action, one end, and never closed beside an action', async () => {
    const c = await aCompany();
    const statuses = (answers: PromiseSettledResult<{ statusCode: number }>[]) => answers.map((answer) => (answer.status === 'fulfilled' ? answer.value.statusCode : answer.reason));
    for (let round = 0; round < ROUNDS; round += 1) {
      const event = await c.report();
      const path = at(c.first.id, event.id);
      const body = todo();
      expect(statuses(await atOnce([0, 1, 2].map(() => async () => send(c.boss.token, 'POST', `${path}/actions`, body)))).sort()).toEqual([200, 200, 201]);
      const action = (await read(c.boss.token, c.first.id, event.id)).actions[0]!;
      const ends = statuses(await atOnce([async () => send(c.boss.token, 'POST', `${path}/actions/${action.id}/done`), async () => send(c.chief.token, 'POST', `${path}/actions/${action.id}/withdraw`, { reason: 'Erreur' })]));
      expect(ends.sort()).toEqual([200, 409]);

      // The same key on two reports at once: neither lock holds the other, the index decides.
      const [left, right] = [await c.report(), await c.report()];
      const shared = todo();
      expect(statuses(await atOnce([left, right].map((one) => async () => send(c.boss.token, 'POST', at(c.first.id, one.id, '/actions'), shared)))).sort()).toEqual([201, 409]);

      const open = await c.report();
      const [added, closed] = statuses(await atOnce([async () => send(c.boss.token, 'POST', at(c.first.id, open.id, '/actions'), todo()), async () => send(c.chief.token, 'POST', at(c.first.id, open.id, '/close'), { reason: 'Rien à faire' })]));
      const kept = await h.base.hseEvent.findUniqueOrThrow({ where: { id: open.id }, include: { closing: true, actions: true } });
      // Closed, then opened again by the action; or the action first, and never closed beside it.
      expect([added, closed]).toEqual([201, kept.closing ? 200 : 409]);
      if (kept.closing) {
        expect(kept.closing.at.getTime()).toBeLessThanOrEqual(kept.actions[0]!.createdAt.getTime());
      }

      const gone = await c.report();
      const [late, cancelled] = statuses(await atOnce([async () => send(c.boss.token, 'POST', at(c.first.id, gone.id, '/actions'), todo()), async () => send(c.chief.token, 'POST', at(c.first.id, gone.id, '/cancel'), { reason: 'Doublon' })]));
      const over = await h.base.hseEvent.findUniqueOrThrow({ where: { id: gone.id }, include: { actions: true } });
      // Cancelled either way: the action before it, or refused.
      expect([late, cancelled]).toEqual([over.actions.length === 1 ? 201 : 409, 200]);
      if (over.actions[0]) {
        expect(over.actions[0].createdAt.getTime()).toBeLessThanOrEqual(over.cancelledAt!.getTime());
      }
    }
  });

  it('closes or adds in either order, one after the other', async () => {
    const c = await aCompany();
    const [a, b] = [await c.report(), await c.report()];
    const add = (id: string) => send(c.boss.token, 'POST', at(c.first.id, id, '/actions'), todo());
    const close = (id: string) => send(c.boss.token, 'POST', at(c.first.id, id, '/close'), { reason: 'Rien' });
    expect([(await close(a.id)).statusCode, (await add(a.id)).statusCode]).toEqual([200, 201]);
    expect([(await add(b.id)).statusCode, (await close(b.id)).statusCode]).toEqual([201, 409]);
    expect([(await read(c.boss.token, c.first.id, a.id)).closing?.reason, (await read(c.boss.token, c.first.id, b.id)).closing]).toEqual(['Rien', null]);
  });

  it('holds them in the database: ended once, never deleted, opened by an erased account and the report’s end of keeping alone', async () => {
    const c = await aCompany();
    const event = await c.report();
    const sibling = await c.report();
    const on = { organizationId: c.organizationId, worksiteId: c.first.id, eventId: event.id };
    const add = (over: object = {}) => h.base.hseAction.create({ data: { ...on, requestId: randomUUID(), text: 'Ranger', createdById: c.boss.id, ownerId: c.foreman.id, ...over } });
    const sql = (id: string, set: string, door = '') =>
      h.base.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${door}, true)`;
        await tx.$executeRawUnsafe(`UPDATE "public"."hse_actions" SET ${set} WHERE "id" = '${id}'::uuid`);
      });

    for (const over of [{ text: null }, { createdById: null }, { doneAt: new Date(), doneById: c.boss.id }, { withdrawnAt: new Date() }]) {
      await expect(add(over)).rejects.toThrow(/added with what to do/);
    }
    await expect(add({ worksiteId: c.second.id })).rejects.toThrow(/fk_hse_actions_hse_events|Foreign key/);
    const open = await add();
    await expect(h.base.hseAction.delete({ where: { id: open.id } })).rejects.toThrow(/never deleted/);
    const BOSS = `'${c.boss.id}'::uuid`;
    for (const set of [`"text" = 'Autre'`, `"text" = NULL`, `"due_on" = now()`, `"done_at" = now()`, `"withdrawn_at" = now(), "withdrawn_by_id" = ${BOSS}`, `"done_at" = now(), "done_by_id" = ${BOSS}, "text" = 'Autre'`]) {
      await expect(sql(open.id, set)).rejects.toThrow(/only ever done, or withdrawn/);
    }
    await expect(sql(open.id, `"done_at" = now(), "done_by_id" = ${BOSS}, "withdrawn_at" = now(), "withdrawn_by_id" = ${BOSS}, "withdraw_reason" = 'x'`)).rejects.toThrow(/ck_hse_actions_one_end/);
    await sql(open.id, `"withdrawn_at" = now(), "withdrawn_by_id" = ${BOSS}, "withdraw_reason" = 'Doublon'`);
    for (const set of [`"withdraw_reason" = 'Autre'`, `"withdrawn_at" = NULL, "withdrawn_by_id" = NULL, "withdraw_reason" = NULL`, `"done_at" = now(), "done_by_id" = ${BOSS}`, `"owner_id" = NULL, "due_on" = now()`]) {
      await expect(sql(open.id, set)).rejects.toThrow(/done or withdrawn is never changed/);
    }

    const closing = await h.base.hseEventClosing.create({ data: { ...on, byId: c.boss.id, reason: 'Rien' } });
    await expect(h.base.hseEventClosing.create({ data: { ...on, eventId: sibling.id, byId: c.boss.id } })).rejects.toThrow(/closed by someone, with why/);
    await expect(h.base.hseEventClosing.delete({ where: { eventId: event.id } })).rejects.toThrow(/never deleted/);
    await expect(h.base.hseEventClosing.update({ where: { eventId: event.id }, data: { reason: 'Autre' } })).rejects.toThrow(/never changed/);
    await expect(h.base.hseEventClosing.update({ where: { eventId: event.id }, data: { reason: null } })).rejects.toThrow(/never changed/);
    const shut = (door: string, over: object = {}) =>
      h.base.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('chantia.anonymise_hse_event', ${door}, true)`;
        await tx.hseEventClosing.update({ where: { eventId: event.id }, data: { reason: null, ...over } });
      });

    // The end of keeping, for this report only, what it says and nothing else.
    const EMPTIED = `"text" = NULL, "withdraw_reason" = NULL`;
    await expect(sql(open.id, EMPTIED, sibling.id)).rejects.toThrow(/never changed/);
    await expect(sql(open.id, `"text" = NULL`, event.id)).rejects.toThrow(/never changed/);
    await expect(sql(open.id, `${EMPTIED}, "due_on" = now()`, event.id)).rejects.toThrow(/never changed/);
    await expect(shut(sibling.id)).rejects.toThrow(/never changed/);
    await expect(shut(event.id, { at: new Date(0) })).rejects.toThrow(/never changed/);
    await sql(open.id, EMPTIED, event.id);
    await shut(event.id);
    expect((await read(c.boss.token, c.first.id, event.id)).actions[0]).toMatchObject({ text: null, withdrawn: { at: expect.any(String), reason: null } });
    expect((await read(c.boss.token, c.first.id, event.id)).closing).toMatchObject({ at: closing.at.toISOString(), reason: null });

    // Whoever is erased: the ids go by the keys themselves, the rows stay.
    const late = await add({ ownerId: c.chief.id, createdById: c.chief.id });
    await sql(late.id, `"done_at" = now(), "done_by_id" = '${c.chief.id}'::uuid`);
    const third = await c.report();
    const taken = await add({ eventId: third.id });
    await sql(taken.id, `"withdrawn_at" = now(), "withdrawn_by_id" = '${c.chief.id}'::uuid, "withdraw_reason" = 'Doublon'`);
    await h.base.hseEventClosing.create({ data: { ...on, eventId: third.id, byId: c.chief.id, reason: 'Rien' } });
    await h.base.userAccess.deleteMany({ where: { userId: { in: [c.chief.id] } } });
    await h.base.user.delete({ where: { id: c.chief.id } });
    expect((await read(c.boss.token, c.first.id, event.id)).actions[1]).toMatchObject({ text: 'Ranger', ownerLabel: null, doneAt: expect.any(String), doneByLabel: null });
    expect(await read(c.boss.token, c.first.id, third.id)).toMatchObject({
      state: 'closed',
      closing: { at: expect.any(String), byLabel: null, reason: 'Rien' },
      actions: [{ text: 'Ranger', withdrawn: { at: expect.any(String), byLabel: null, reason: 'Doublon' } }],
    });

    const standing = await h.base.hseAction.create({ data: { ...on, eventId: sibling.id, requestId: randomUUID(), text: 'Ranger', createdById: c.boss.id } });
    await h.base.hseEvent.update({ where: { id: sibling.id }, data: { cancelledAt: new Date(), cancelReason: 'Doublon' } });
    await expect(add({ eventId: sibling.id })).rejects.toThrow(/cancelled hse_event takes no hse_action/);
    await expect(sql(standing.id, `"done_at" = now(), "done_by_id" = ${BOSS}`)).rejects.toThrow(/cancelled hse_event are never changed/);
    await expect(h.base.hseEventClosing.create({ data: { ...on, eventId: sibling.id, byId: c.boss.id, reason: 'x' } })).rejects.toThrow(/cancelled hse_event is never closed/);
  });

  it('goes with the demo when it is reset', async () => {
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
    const c = await aCompany();
    const organizationId = DEMO_ORGANIZATION_ID;
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Démo', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const event = await h.base.hseEvent.create({ data: { organizationId, worksiteId: worksite.id, requestId: randomUUID(), kind: 'accident', severity: 'medical', occurredAt: new Date(), description: 'Démo' } });
    const on = { organizationId, worksiteId: worksite.id, eventId: event.id };
    await h.base.hseEventClosing.create({ data: { ...on, byId: c.boss.id, reason: 'Démo' } });
    const action = await h.base.hseAction.create({ data: { ...on, requestId: randomUUID(), text: 'Démo', createdById: c.boss.id } });
    await h.base.hseAction.update({ where: { id: action.id }, data: { doneAt: new Date(), doneById: c.boss.id } });

    await reset(h.base);

    expect([await h.base.hseAction.count({ where: { organizationId } }), await h.base.hseEventClosing.count({ where: { organizationId } })]).toEqual([0, 0]);
  });
});
