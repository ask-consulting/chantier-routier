import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IActivityPage, Permission, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorksiteActivityHandler } from '../../src/app/activity/application/activity.handlers';
import { ACTIVITY_PORT } from '../../src/app/activity/domain/activity.port';
import { ActivityRepository } from '../../src/app/activity/infrastructure/activity.repository';
import { ActivityController } from '../../src/app/activity/presentation/activity.controller';
import { ATTENDANCE_HANDLERS } from '../../src/app/attendance/application/attendance.handlers';
import { ATTENDANCE_PORT } from '../../src/app/attendance/domain/ports/attendance.port';
import { AttendanceRepository } from '../../src/app/attendance/infrastructure/repositories/attendance.repository';
import { AttendanceController } from '../../src/app/attendance/presentation/controllers/attendance.controller';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCOUNT_NAMES } from '../../src/app/shared/accounts/account-names.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { buildTenantPrismaClient } from '../../src/app/shared/prisma/tenant-prisma.client';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness, ROUNDS, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-activity-timesheets-spec-6c13';
const ISSUER = 'chantia-identity';
const DAY = '2026-11-20';

/**
 * The roll call in the feed (docs/26 §2): one line a day validated, with how
 * many present and absent; one line a day corrected, naming whose — never
 * why, never the kind of an absence. A worker is named only under
 * timesheet:read on the worksite.
 */
describe('timesheets in the activity feed, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  let reads = 0;
  const counted = (h.base as PrismaClient).$extends({
    query: {
      $allOperations({ args, query }) {
        reads += 1;
        return query(args);
      },
    },
  });
  const feedPrisma = buildTenantPrismaClient(counted as unknown as PrismaClient, h.tenant, { enabled: true });

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [AttendanceController, ActivityController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: ATTENDANCE_PORT, useValue: new AttendanceRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: ACTIVITY_PORT, useValue: new ActivityRepository(feedPrisma) },
        { provide: ACCOUNT_NAMES, useValue: new PrismaAccountDirectory(new IdentityPrismaService(feedPrisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...ATTENDANCE_HANDLERS,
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

  const call = (token: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  const status = (reply: PromiseSettledResult<{ statusCode: number }>) => (reply.status === 'fulfilled' ? reply.value.statusCode : 0);

  /** A worksite with `crew` workers on it, and a sibling worksite; a timekeeper there, a looker, and one who reads the timesheet elsewhere only. */
  async function aCompany(crew = 3) {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }, { role: UserRole.FOREMAN }]);
    const site = (name: string) =>
      h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const [worksite, elsewhere] = [await site('RN7'), await site('RN8')];
    const workers = [];
    for (let i = 0; i < crew; i += 1) {
      const worker = await h.base.worker.create({ data: { organizationId, name: `Ouvrier ${i + 1} ${randomUUID().slice(0, 4)}` } });
      await h.base.worksiteWorker.create({ data: { organizationId, worksiteId: worksite.id, workerId: worker.id, payMode: 'day', rate: 40_000n } });
      workers.push(worker);
    }
    const token = (id: string, role: UserRole) => jwt.signAsync({ sub: id, org: organizationId, role, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const holding = async (index: number, permissions: Permission[], worksiteIds: string[], others: Permission[] = []) => {
      const account = accounts[index]!;
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      for (const [perms, sites] of [[permissions, worksiteIds], ...(others.length ? [[others, [elsewhere.id]]] : [])] as [Permission[], string[]][]) {
        const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: perms } });
        await h.base.userAccess.create({
          data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: sites.map((worksiteId) => ({ organizationId, worksiteId })) } },
        });
      }
      h.access.changed();
      return { id: account.id, token: await token(account.id, UserRole.FOREMAN) };
    };
    const keeper = await holding(0, [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE, Permission.TIMESHEET_CORRECT], [worksite.id]);
    const looker = await holding(1, [Permission.WORKSITE_READ], [worksite.id]);
    // timesheet:read, but on the other worksite only.
    const outsider = await holding(2, [Permission.WORKSITE_READ], [worksite.id], [Permission.WORKSITE_READ, Permission.TIMESHEET_READ]);
    const tally = (present: boolean, workerId: string, reason?: string) =>
      call(keeper.token, 'PUT', `/worksites/${worksite.id}/attendance/${DAY}/workers/${workerId}`, { present, ...(reason ? { reason } : {}) });
    const validate = () => call(keeper.token, 'POST', `/worksites/${worksite.id}/attendance/${DAY}/validate`);
    return { worksite, workers, keeper, looker, outsider, tally, validate };
  }
  type Company = Awaited<ReturnType<typeof aCompany>>;
  const timesheetsIn = async (c: Company, token = c.keeper.token) =>
    ((await call(token, 'GET', `/worksites/${c.worksite.id}/activity?limit=50`)).json() as IActivityPage).items.filter((item) => item.kind.startsWith('timesheet.'));

  it('tells a day validated once — how many present and absent, the untapped absent — and its corrections, without why', async () => {
    const c = await aCompany(3);
    expect((await c.tally(true, c.workers[0]!.id)).statusCode).toBe(200);
    expect((await c.tally(false, c.workers[1]!.id)).statusCode).toBe(200);
    expect((await c.validate()).statusCode).toBe(200);
    // Validating again changes nothing, and tells nothing.
    expect((await c.validate()).statusCode).toBe(200);
    expect((await c.tally(false, c.workers[0]!.id, 'Congé sans solde oublié')).statusCode).toBe(200);
    // The same value again is no correction: nothing to tell.
    expect((await c.tally(false, c.workers[0]!.id, 'Encore')).statusCode).toBe(200);

    const items = await timesheetsIn(c);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'timesheet.corrected', params: { date: DAY }, subjectId: c.workers[0]!.id, subjectLabel: c.workers[0]!.name, task: null, actor: expect.objectContaining({ id: c.keeper.id }) }),
      expect.objectContaining({ kind: 'timesheet.validated', params: { date: DAY, present: 1, absent: 2 }, subjectId: null, subjectLabel: null, actor: expect.objectContaining({ id: c.keeper.id }) }),
    ]);
    expect(saidIn(items)).not.toMatch(/Congé|solde|Encore|reason|40000|rate/i);
  });

  it('names the worker only to whoever reads the timesheet on this worksite', async () => {
    const c = await aCompany(1);
    await c.tally(true, c.workers[0]!.id);
    await c.validate();
    await c.tally(false, c.workers[0]!.id, 'Erreur');
    for (const viewer of [c.looker, c.outsider]) {
      const corrected = (await timesheetsIn(c, viewer.token)).find((item) => item.kind === 'timesheet.corrected');
      expect(corrected).toMatchObject({ subjectLabel: null, subjectId: null, params: { date: DAY } });
    }
    expect((await timesheetsIn(c, c.keeper.token)).find((item) => item.kind === 'timesheet.corrected')).toMatchObject({ subjectLabel: c.workers[0]!.name });
  });

  it('tells a day validated once, even with a worker tallied after and the day validated again — the counts are the day’s at its validation', async () => {
    const c = await aCompany(2);
    await c.tally(true, c.workers[0]!.id);
    expect((await c.validate()).statusCode).toBe(200);
    // A worker added to the worksite and tallied after the validation: a correction of the
    // validated day (a reason asked), on a line of its own.
    const late = await h.base.worker.create({ data: { organizationId: c.worksite.organizationId, name: `Tardif ${randomUUID().slice(0, 4)}` } });
    await h.base.worksiteWorker.create({ data: { organizationId: c.worksite.organizationId, worksiteId: c.worksite.id, workerId: late.id, payMode: 'day', rate: 40_000n } });
    expect((await c.tally(true, late.id, 'Arrivé à midi')).statusCode).toBe(200);
    expect((await c.validate()).statusCode).toBe(200);
    expect((await timesheetsIn(c)).map((item) => [item.kind, item.params])).toEqual([
      ['timesheet.corrected', { date: DAY }],
      ['timesheet.validated', { date: DAY, present: 1, absent: 1 }],
    ]);
  });

  it('tells a day validated twice at once only once', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const c = await aCompany(2);
      await c.tally(true, c.workers[0]!.id);
      const replies = await atOnce([() => c.validate(), () => c.validate()]);
      expect(replies.map(status)).toEqual([200, 200]);
      expect(await timesheetsIn(c)).toEqual([expect.objectContaining({ kind: 'timesheet.validated', params: { date: DAY, present: 1, absent: 1 } })]);
    }
  });

  it('reads twenty corrections, and the workers’ and authors’ names, at the cost of one', async () => {
    const cost = async (count: number) => {
      const c = await aCompany(count);
      for (const worker of c.workers) {
        await c.tally(true, worker.id);
      }
      await c.validate();
      for (const worker of c.workers) {
        await c.tally(false, worker.id, 'Erreur');
      }
      reads = 0;
      const items = await timesheetsIn(c);
      expect(items.filter((item) => item.kind === 'timesheet.corrected' && item.subjectLabel !== null)).toHaveLength(count);
      return reads;
    };
    expect(await cost(20)).toBe(await cost(1));
  });
});
