import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACTIVITY_ERRORS,
  ACTIVITY_OUTSIDE_KINDS,
  ControlResult,
  ExternalRole,
  type IActivityPage,
  Permission,
  UserRole,
} from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ActivityLog, type ActivityEventInput } from '../../src/app/shared/activity/activity-log';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-activity-http-spec-3f9a';
const ISSUER = 'chantia-identity';

/**
 * The worksite's activity feed through HTTP (docs/26 §4): the real guards and
 * Postgres. Each company its own; an outside party their kinds only, their
 * worksite only, nobody named but themself; pages that lose nothing and
 * double nothing; the table itself is `activity-events.int.spec.ts`'s.
 */
describe('the activity feed, through HTTP', () => {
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
      controllers: [ActivityController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(h.prisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetWorksiteActivityHandler,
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

  const tokenOf = (organizationId: string, id: string) => jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });

  /** A company with two worksites; a reader holding `permissions` on every one; who acted. */
  async function aCompany(permissions: Permission[] = [Permission.WORKSITE_READ, Permission.PLAN_READ, Permission.EXPENSE_READ]) {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const site = (name: string) => h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress' } });
    const [x, y] = [await site('RN7'), await site('RN8')];
    const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
    const reader = accounts[0]!;
    await h.base.userAccess.deleteMany({ where: { userId: reader.id } });
    await h.base.userAccess.create({ data: { organizationId, userId: reader.id, profileId: profile.id, allWorksites: true } });
    h.access.changed();
    const event = (over: Partial<ActivityEventInput> & Pick<ActivityEventInput, 'kind' | 'params'>, worksiteId = x.id) =>
      h.base.$transaction((tx) =>
        ActivityLog.record(tx as never, organizationId, { worksiteId, occurredAt: new Date(), actorId: accounts[1]!.id, task: null, subject: null, ...over } as ActivityEventInput),
      );
    return { organizationId, x, y, reader: { id: reader.id, token: await tokenOf(organizationId, reader.id) }, actor: accounts[1]!, event };
  }

  /** An engineer of that company on the worksites given. */
  async function anEngineer(organizationId: string, worksiteIds: string[]) {
    const account = await h.as(organizationId, () =>
      h.users.save(
        User.create({
          id: randomUUID(),
          organizationId,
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
    const profile = await h.base.accessProfile.findFirstOrThrow({ where: { organizationId, presetKey: 'engineer' } });
    await h.base.userAccess.deleteMany({ where: { userId: account.id } });
    await h.base.userAccess.create({
      data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) } },
    });
    h.access.changed();
    return { id: account.id, token: await tokenOf(organizationId, account.id) };
  }

  const read = (token: string, worksiteId: string, query = '') => app.inject({ method: 'GET', url: `/worksites/${worksiteId}/activity${query}`, headers: { authorization: `Bearer ${token}` } });
  const page = async (token: string, worksiteId: string, query = '') => {
    const reply = await read(token, worksiteId, query);
    expect(reply.statusCode).toBe(200);
    return reply.json() as IActivityPage;
  };
  const at = (iso: string) => new Date(iso);
  const DONE = { kind: 'task.done', params: {} } as const;

  it('reads a worksite’s events newest first, named, linked only with the right to open them — and nothing of another company', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    const task = { id: randomUUID(), label: 'Bordures T2' };
    await a.event({ ...DONE, occurredAt: at('2026-12-01T08:00:00Z'), task, subject: { id: task.id, label: null } });
    await a.event({ kind: 'expense.recorded', params: { type: 'fuel' }, occurredAt: at('2026-12-02T08:00:00Z'), subject: { id: randomUUID(), label: null } });
    await a.event({ kind: 'journal.noted', params: { date: '2026-12-03' }, occurredAt: at('2026-12-03T08:00:00Z'), subject: { id: randomUUID(), label: null } });
    await a.event({ ...DONE, occurredAt: at('2026-12-04T08:00:00Z') }, a.y.id);
    await b.event({ ...DONE, occurredAt: at('2026-12-05T08:00:00Z') });

    const feed = await page(a.reader.token, a.x.id);
    expect(feed.items.map((item) => item.kind)).toEqual(['journal.noted', 'expense.recorded', 'task.done']);
    expect(feed.items[2]).toMatchObject({ occurredAt: '2026-12-01T08:00:00.000Z', actor: { id: a.actor.id }, task, subjectLabel: null });
    expect(feed.items[2]!.actor!.label.length).toBeGreaterThan(0);
    // plan:read and expense:read open theirs; journal:read is not held — shown, without a link.
    expect(feed.items.map((item) => item.subjectId !== null)).toEqual([false, true, true]);
    expect(feed).toMatchObject({ nextCursor: null, trackedSince: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });

    // Another company's worksite: as if none.
    expect((await read(a.reader.token, b.x.id)).statusCode).toBe(404);
  });

  it('names a worker as now, within the company, to whoever reads the timesheet — one deleted, or of another company, names nobody', async () => {
    const [a, b] = [await aCompany([Permission.WORKSITE_READ, Permission.TIMESHEET_READ]), await aCompany()];
    const [kept, deleted] = await Promise.all(['Hedi Trabelsi', 'Sami Ben Ali'].map((name) => h.base.worker.create({ data: { organizationId: a.organizationId, name } })));
    const elsewhere = await h.base.worker.create({ data: { organizationId: b.organizationId, name: 'Karim Jaziri' } });
    const corrected = (workerId: string, hour: number) =>
      a.event({ kind: 'timesheet.corrected', params: { date: '2026-12-05' }, occurredAt: at(`2026-12-05T0${hour}:00:00Z`), subject: { id: workerId, label: null } });
    await corrected(kept.id, 3);
    await corrected(deleted.id, 2);
    await corrected(elsewhere.id, 1);
    await h.base.worker.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });
    await h.base.worker.update({ where: { id: kept.id }, data: { name: 'Hedi Trabelsi-Mansour' } });

    const feed = await page(a.reader.token, a.x.id);
    expect(feed.items.map((item) => item.subjectLabel)).toEqual(['Hedi Trabelsi-Mansour', null, null]);
  });

  it('gives an outside party their kinds only, filtered before the page’s bound, nobody named but themself, no link — and 404 elsewhere', async () => {
    const c = await aCompany();
    const engineer = await anEngineer(c.organizationId, [c.x.id]);
    // Newest first: ten events they do not see, then one they do — a page of 2 must still reach it.
    await c.event({ ...DONE, occurredAt: at('2026-12-01T08:00:00Z'), subject: { id: randomUUID(), label: null } });
    await c.event({ kind: 'measurement.refused', params: { number: 3 }, occurredAt: at('2026-12-01T09:00:00Z'), actorId: engineer.id });
    await c.event({ kind: 'control.checked', params: { result: ControlResult.ACCEPTED, photoCount: 2 }, occurredAt: at('2026-12-01T10:00:00Z') });
    for (let i = 0; i < 10; i += 1) {
      await c.event({ kind: 'quantity.recorded', params: { quantity: 1, unit: 'ml', pkStartM: null, pkEndM: null }, occurredAt: at(`2026-12-02T0${i}:00:00Z`), subject: { id: randomUUID(), label: 'Bordures' } });
    }
    await c.event({ kind: 'equipment.logged', params: { date: '2026-12-03', hours: 7 }, occurredAt: at('2026-12-03T08:00:00Z'), subject: { id: randomUUID(), label: 'Pelle' } });

    const first = await page(engineer.token, c.x.id, '?limit=2');
    expect(first.items.map((item) => item.kind)).toEqual(['control.checked', 'measurement.refused']);
    const rest = await page(engineer.token, c.x.id, `?limit=2&cursor=${first.nextCursor}`);
    expect(rest.items.map((item) => item.kind)).toEqual(['task.done']);
    const seen = [...first.items, ...rest.items];
    expect(seen.every((item) => (ACTIVITY_OUTSIDE_KINDS as readonly string[]).includes(item.kind))).toBe(true);
    expect(seen.map((item) => item.actor)).toEqual([null, { id: engineer.id, label: 'Nadia Gharbi' }, null]);
    expect(seen.every((item) => item.subjectId === null && item.subjectLabel === null)).toBe(true);
    // Their worksite only.
    expect((await read(engineer.token, c.y.id)).statusCode).toBe(404);
  });

  it('pages back in time without losing or doubling one — the same instant included, newer events meanwhile changing nothing', async () => {
    const c = await aCompany();
    const same = at('2026-12-05T08:00:00.123Z');
    for (const occurredAt of [at('2026-12-04T08:00:00Z'), same, same, same, at('2026-12-06T08:00:00Z')]) {
      await c.event({ ...DONE, occurredAt });
    }
    const all = (await page(c.reader.token, c.x.id)).items.map((item) => item.id);
    expect(all).toHaveLength(5);

    const seen: string[] = [];
    let cursor: string | null = '';
    for (let round = 0; cursor !== null && round < 10; round += 1) {
      const one: IActivityPage = await page(c.reader.token, c.x.id, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...one.items.map((item) => item.id));
      if (round === 0) {
        await c.event({ ...DONE, occurredAt: at('2026-12-07T08:00:00Z') });
      }
      cursor = one.nextCursor;
    }
    expect(seen).toEqual(all);
  });

  it('refuses a cursor it did not make and a limit out of its bounds', async () => {
    const c = await aCompany();
    await c.event(DONE);
    const codes = async (query: string) => {
      const reply = await read(c.reader.token, c.x.id, query);
      expect(reply.statusCode).toBe(400);
      return (reply.json() as { errors: { code: string }[] }).errors.map((error) => error.code);
    };
    const made = Buffer.from(`2026-02-30T08:00:00.000Z|${randomUUID()}`).toString('base64url');
    for (const cursor of ['x', 'bm90IGEgY3Vyc29y', made, `${Buffer.from(`2026-12-01T08:00:00.000Z|${randomUUID()}`).toString('base64url')}=`]) {
      expect(await codes(`?cursor=${encodeURIComponent(cursor)}`)).toEqual([ACTIVITY_ERRORS.invalidCursor]);
    }
    for (const limit of ['0', '51', '-1', '1.5', 'abc', '020', '']) {
      expect(await codes(`?limit=${limit}`)).toEqual([ACTIVITY_ERRORS.invalid]);
    }
    expect((await page(c.reader.token, c.x.id, '?limit=50')).items).toHaveLength(1);
  });
});
