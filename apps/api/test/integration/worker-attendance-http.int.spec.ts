import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExternalRole, PayMode, Permission, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetWorkerAttendanceMonthHandler } from '../../src/app/attendance/application/attendance.handlers';
import { ATTENDANCE_PORT } from '../../src/app/attendance/domain/ports/attendance.port';
import { AttendanceRepository } from '../../src/app/attendance/infrastructure/repositories/attendance.repository';
import { WorkerAttendanceController } from '../../src/app/attendance/presentation/controllers/attendance.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness, saidIn } from './harness';

const SECRET = 'test-only-secret-for-the-worker-attendance-http-spec-3a9f';
const ISSUER = 'chantia-identity';
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * A worker's month on a worksite, through HTTP: the real guards in their
 * order, the real repository on a real database. Who reads it, who reads the
 * amounts — and what another worksite, another company or an outside party
 * gets: exactly what an unknown id gets, or nothing at all.
 */
describe('a worker’s month on a worksite, through HTTP', () => {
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
      controllers: [WorkerAttendanceController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: ATTENDANCE_PORT, useValue: new AttendanceRepository(h.prisma) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetWorkerAttendanceMonthHandler,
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
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A staff account of the company, on the worksites given, with its role's base profile — and a token. */
  async function staff(
    organizationId: string,
    role: UserRole,
    worksiteIds: string[],
    externalRole: ExternalRole | null = null,
    also: { role: UserRole; worksiteIds: string[] }[] = [],
  ) {
    const account = await h.as(organizationId, () =>
      h.users.save(
        User.create({
          id: randomUUID(),
          organizationId,
          email: `${randomUUID().slice(0, 8)}@staff.int.test`,
          passwordHash: 'scrypt$test',
          firstName: 'Test',
          lastName: role,
          role,
          active: true,
          joinedAt: new Date(),
          ...(externalRole ? { externalRole } : {}),
        }),
      ),
    );
    // The role's base profile, on the worksites given only — an outside party
    // is handed it too, as an administrator could.
    const profile = await h.base.accessProfile.findFirstOrThrow({ where: { organizationId, baseKey: role } });
    await h.base.userAccess.deleteMany({ where: { userId: account.id } });
    for (const access of [{ profileId: profile.id, worksiteIds }, ...(await Promise.all(also.map(async (other) => ({
      profileId: (await h.base.accessProfile.findFirstOrThrow({ where: { organizationId, baseKey: other.role } })).id,
      worksiteIds: other.worksiteIds,
    }))))]) {
      await h.base.userAccess.create({
        data: {
          organizationId,
          userId: account.id,
          profileId: access.profileId,
          allWorksites: false,
          worksites: { create: access.worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) },
        },
      });
    }
    h.access.changed();
    const token = await jwt.signAsync(
      { sub: account.id, org: organizationId, role, email: account.email },
      { secret: SECRET, issuer: ISSUER, expiresIn: 300 },
    );
    return token;
  }

  /** Adds to a staff account a profile of the permissions given: on the whole company, or on the worksites given. */
  async function plus(organizationId: string, token: string, permissions: Permission[], worksiteIds: 'all' | string[]) {
    const userId = (jwt.decode(token) as { sub: string }).sub;
    const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
    await h.base.userAccess.create({
      data: {
        organizationId,
        userId,
        profileId: profile.id,
        allWorksites: worksiteIds === 'all',
        worksites: { create: (worksiteIds === 'all' ? [] : worksiteIds).map((worksiteId) => ({ organizationId, worksiteId })) },
      },
    });
    h.access.changed();
    return token;
  }

  /** A company: two worksites; Hedi on the first, paid by the day; Karim only ever on the second. */
  async function aCompany() {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const site = (name: string) =>
      h.base.worksite.create({
        data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: at('2026-11-01') },
      });
    const [first, second] = [await site('RN7'), await site('RN8')];
    const worker = (name: string) => h.base.worker.create({ data: { organizationId, name, qualification: 'Manœuvre' } });
    const [hedi, karim] = [await worker('Hedi Jaziri'), await worker('Karim Ayari')];
    await h.base.worksiteWorker.create({ data: { organizationId, worksiteId: first.id, workerId: hedi.id, payMode: PayMode.DAY, rate: 60_000n } });
    await h.base.worksiteWorker.create({ data: { organizationId, worksiteId: second.id, workerId: karim.id, payMode: PayMode.DAY, rate: 50_000n } });
    const task = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: first.id, level: 'task', label: 'Couche de base', sortOrder: 1 } });
    const days = [
      { date: '2026-11-30', present: true, hoursWorked: 8, taskId: null, payMode: PayMode.DAY, rate: 55_000n, validatedAt: new Date() },
      { date: '2026-12-01', present: true, hoursWorked: 8, taskId: task.id, payMode: PayMode.DAY, rate: 60_000n, validatedAt: new Date() },
      { date: '2026-12-02', present: false, hoursWorked: 0, taskId: null, payMode: null, rate: null, validatedAt: new Date() },
      { date: '2026-12-03', present: true, hoursWorked: 4, taskId: null, payMode: PayMode.DAY, rate: 60_000n, validatedAt: null },
    ];
    for (const day of days) {
      await h.base.timesheet.create({ data: { organizationId, worksiteId: first.id, workerId: hedi.id, ...day, date: at(day.date) } });
    }
    // Hedi lent to the second worksite for a day: not a day of the first.
    await h.base.timesheet.create({
      data: { organizationId, worksiteId: second.id, workerId: hedi.id, date: at('2026-12-05'), present: true, hoursWorked: 8, payMode: PayMode.DAY, rate: 70_000n },
    });
    // Karim's day is on the second worksite, never the first.
    await h.base.timesheet.create({
      data: { organizationId, worksiteId: second.id, workerId: karim.id, date: at('2026-12-01'), present: true, hoursWorked: 8, payMode: PayMode.DAY, rate: 50_000n },
    });
    return { organizationId, first, second, hedi, karim, task };
  }

  const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
  const monthOf = (c: { first: { id: string }; hedi: { id: string } }, month = '2026-12') =>
    `/worksites/${c.first.id}/workers/${c.hedi.id}/attendance?month=${month}`;

  it('gives the foreman the days of the month on the worksite — and no amount', async () => {
    const c = await aCompany();
    const foreman = await staff(c.organizationId, UserRole.FOREMAN, [c.first.id]);

    const read = await get(foreman, monthOf(c));
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({
      workerId: c.hedi.id,
      workerName: 'Hedi Jaziri',
      qualification: 'Manœuvre',
      worksiteId: c.first.id,
      // Put on the worksite today, first pointed there on 30 November: the earlier.
      onWorksiteFrom: '2026-11-30',
      month: '2026-12',
      days: [
        { date: '2026-12-01', present: true, absence: null, task: { id: c.task.id, label: 'Couche de base' }, validated: true, hours: 8, extraHours: 0 },
        { date: '2026-12-02', present: false, absence: null, task: null, validated: true, hours: 0, extraHours: 0 },
        { date: '2026-12-03', present: true, absence: null, task: null, validated: false, hours: 4, extraHours: 0 },
      ],
    });
    expect(saidIn(read.body)).not.toMatch(/pay|rate|60000/);

    // The month before, on its own.
    expect((await get(foreman, monthOf(c, '2026-11'))).json().days).toEqual([
      { date: '2026-11-30', present: true, absence: null, task: null, validated: true, hours: 8, extraHours: 0 },
    ]);
  });

  it('dates the first day on the worksite: the day put on it or on one of its tasks, on the site’s clock, if never pointed', async () => {
    const c = await aCompany();
    const foreman = await staff(c.organizationId, UserRole.FOREMAN, [c.first.id]);
    const worker = (name: string) => h.base.worker.create({ data: { organizationId: c.organizationId, name, qualification: null } });
    const [put, tasked] = [await worker('Sami Trabelsi'), await worker('Nabil Gharbi')];
    // 23:30 in UTC on the 3rd is already the 4th in Tunis.
    await h.base.worksiteWorker.create({
      data: { organizationId: c.organizationId, worksiteId: c.first.id, workerId: put.id, payMode: PayMode.DAY, rate: 50_000n, createdAt: new Date('2026-12-03T23:30:00Z') },
    });
    await h.base.taskWorker.create({
      data: { organizationId: c.organizationId, worksiteTaskId: c.task.id, workerId: tasked.id, payMode: PayMode.DAY, rate: 50_000n, createdAt: new Date('2026-12-05T08:00:00Z') },
    });

    const putOn = await get(foreman, `/worksites/${c.first.id}/workers/${put.id}/attendance?month=2026-12`);
    expect(putOn.json()).toMatchObject({ onWorksiteFrom: '2026-12-04', days: [] });
    const onTask = await get(foreman, `/worksites/${c.first.id}/workers/${tasked.id}/attendance?month=2026-12`);
    expect(onTask.statusCode).toBe(200);
    expect(onTask.json().onWorksiteFrom).toBe('2026-12-05');
    // Karim, put on the second worksite today, was pointed there on 1 December: the earlier.
    const elsewhere = await get(await staff(c.organizationId, UserRole.FOREMAN, [c.second.id]), `/worksites/${c.second.id}/workers/${c.karim.id}/attendance?month=2026-12`);
    expect(elsewhere.json().onWorksiteFrom).toBe('2026-12-01');
  });

  it('gives the amounts, computed at the frozen rates, to who reads the pay of the whole company', async () => {
    const c = await aCompany();
    const office = await plus(c.organizationId, await staff(c.organizationId, UserRole.FOREMAN, [c.first.id]), [Permission.PAYROLL_READ], 'all');

    const read = await get(office, monthOf(c));
    expect(read.statusCode).toBe(200);
    expect(read.json().pay).toEqual({ total: 60_000 + 30_000, daysByTask: 0 });
  });

  it('gives no amount for the worksite’s budget alone: the pay is the payroll’s right', async () => {
    const c = await aCompany();
    // The site manager's profile holds budget:read here, and not payroll:read.
    const manager = await staff(c.organizationId, UserRole.SITE_MANAGER, [c.first.id]);

    const read = await get(manager, monthOf(c));
    expect(read.statusCode).toBe(200);
    expect(read.json().days).toHaveLength(3);
    expect(read.json()).not.toHaveProperty('pay');
    expect(saidIn(read.body)).not.toMatch(/pay|60000/);
  });

  it('gives no amount for the payroll’s right held on some worksites only, even this one', async () => {
    const c = await aCompany();
    // A grant drops a company privilege held on a list (COMPANY_PRIVILEGES): the route sees no pay right at all.
    const both = await plus(c.organizationId, await staff(c.organizationId, UserRole.FOREMAN, [c.first.id]), [Permission.PAYROLL_READ], [c.first.id, c.second.id]);

    const read = await get(both, monthOf(c));
    expect(read.statusCode).toBe(200);
    expect(read.json()).not.toHaveProperty('pay');
  });

  it('answers a deleted worker as an unknown one', async () => {
    const c = await aCompany();
    const manager = await staff(c.organizationId, UserRole.SITE_MANAGER, [c.first.id]);
    const missing = randomUUID();
    const nothing = await get(manager, `/worksites/${c.first.id}/workers/${missing}/attendance?month=2026-12`);
    await h.base.worker.update({ where: { id: c.hedi.id }, data: { deletedAt: new Date() } });

    const deleted = await get(manager, monthOf(c));
    expect(deleted.statusCode).toBe(404);
    expect(deleted.body.replace(c.hedi.id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
  });

  it('answers a worker the worksite never had, another worksite and another company exactly as an unknown id', async () => {
    const c = await aCompany();
    const other = await aCompany();
    const foreman = await staff(c.organizationId, UserRole.FOREMAN, [c.first.id]);
    const missing = randomUUID();
    const nothing = await get(foreman, `/worksites/${c.first.id}/workers/${missing}/attendance?month=2026-12`);
    expect(nothing.statusCode).toBe(404);
    const same = (response: { statusCode: number; body: string }, id: string) => {
      expect(response.statusCode).toBe(404);
      expect(response.body.replace(id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
    };

    // Karim, of the same company, was only ever on the second worksite.
    same(await get(foreman, `/worksites/${c.first.id}/workers/${c.karim.id}/attendance?month=2026-12`), c.karim.id);
    // A worker of another company.
    same(await get(foreman, `/worksites/${c.first.id}/workers/${other.hedi.id}/attendance?month=2026-12`), other.hedi.id);

    // The second worksite is not the foreman's; another company's worksite even less.
    expect((await get(foreman, `/worksites/${c.second.id}/workers/${c.karim.id}/attendance?month=2026-12`)).statusCode).toBe(404);
    const stranger = await staff(other.organizationId, UserRole.SITE_MANAGER, [other.first.id]);
    const fromStranger = await get(stranger, monthOf(c));
    expect(fromStranger.statusCode).toBe(404);
    expect(fromStranger.body).not.toMatch(/Hedi|pay/);
  });

  it('gives an outside party nothing — even with a manager’s profile on the worksite', async () => {
    const c = await aCompany();
    const outside = await staff(c.organizationId, UserRole.SITE_MANAGER, [c.first.id], ExternalRole.ENGINEER);

    const read = await get(outside, monthOf(c));
    expect(read.statusCode).toBe(403);
    expect(saidIn(read.body)).not.toMatch(/Hedi|pay|60000/);
  });

  it('refuses what is not a month', async () => {
    const c = await aCompany();
    const foreman = await staff(c.organizationId, UserRole.FOREMAN, [c.first.id]);
    for (const month of ['2026-13', '2026-00', '1999-12', '2101-01', '2026-12-01', 'x', '2026-12&month=2026-11']) {
      expect((await get(foreman, monthOf(c, month))).statusCode).toBe(400);
    }
  });
});
