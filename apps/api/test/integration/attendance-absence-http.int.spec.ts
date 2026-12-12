import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AbsenceKind, AbsencePart, ATTENDANCE_AUTO_REASONS, PayMode, UserRole, type IAttendanceDay } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetAttendanceDayHandler, RecordAttendanceHandler, ValidateAttendanceDayHandler } from '../../src/app/attendance/application/attendance.handlers';
import { ATTENDANCE_PORT } from '../../src/app/attendance/domain/ports/attendance.port';
import { AttendanceRepository } from '../../src/app/attendance/infrastructure/repositories/attendance.repository';
import { AttendanceController } from '../../src/app/attendance/presentation/controllers/attendance.controller';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-attendance-absence-spec-4d1b';
const ISSUER = 'chantia-identity';
const DAY = '2026-12-01';
const PAID_FULL = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
const UNJUSTIFIED_FULL = { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL };

/**
 * The absence on the roll call (docs/21, step B), through HTTP with the real
 * guards on a real database: what a PUT keeps, what it takes off and traces,
 * and the leave a phone's queue may not overwrite without the version read.
 * Everything written is read back through the day's route.
 */
describe('the absence on the roll call, through HTTP', () => {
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
      controllers: [AttendanceController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: ATTENDANCE_PORT, useValue: new AttendanceRepository(h.prisma) },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetAttendanceDayHandler,
        RecordAttendanceHandler,
        ValidateAttendanceDayHandler,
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

  /** A company: a site manager on every worksite, one worksite, Hedi on it. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.SITE_MANAGER }]);
    const manager = accounts[0]!;
    const site = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00.000Z') },
    });
    const hedi = await h.base.worker.create({ data: { organizationId, name: 'Hedi Jaziri', qualification: 'Manœuvre' } });
    await h.base.worksiteWorker.create({ data: { organizationId, worksiteId: site.id, workerId: hedi.id, payMode: PayMode.DAY, rate: 60_000n } });
    const token = await jwt.signAsync(
      { sub: manager.id, org: organizationId, role: UserRole.SITE_MANAGER, email: manager.email },
      { secret: SECRET, issuer: ISSUER, expiresIn: 300 },
    );
    const url = `/worksites/${site.id}/attendance/${DAY}`;
    const put = (body: Record<string, unknown>) =>
      app.inject({ method: 'PUT', url: `${url}/workers/${hedi.id}`, headers: { authorization: `Bearer ${token}` }, payload: body });
    const read = async () => {
      const response = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
      expect(response.statusCode).toBe(200);
      return (response.json() as IAttendanceDay).entries.find((entry) => entry.workerId === hedi.id)!;
    };
    const validate = () => app.inject({ method: 'POST', url: `${url}/validate`, headers: { authorization: `Bearer ${token}` } });
    return { organizationId, site, hedi, put, read, validate };
  }

  const staleOnAbsence = (response: { statusCode: number; json(): unknown }) => {
    expect(response.statusCode).toBe(409);
    expect((response.json() as { errors: unknown }).errors).toEqual([{ field: 'absence', code: 'form.errors.stale', message: expect.any(String) }]);
  };

  it('keeps a leave a PUT replayed without `absence` leaves out', async () => {
    const c = await aCompany();
    expect((await c.put({ present: false, absence: PAID_FULL })).statusCode).toBe(200);
    // The phone's old queue, which never sends `absence`.
    expect((await c.put({ present: false })).statusCode).toBe(200);

    expect(await c.read()).toMatchObject({ present: false, absence: PAID_FULL, corrections: [] });
  });

  it('takes an unjustified whole day off by « Present » and traces it — and keeps half a day', async () => {
    const c = await aCompany();
    await c.put({ present: false, absence: UNJUSTIFIED_FULL });
    expect((await c.put({ present: true })).statusCode).toBe(200);

    const after = await c.read();
    expect(after).toMatchObject({ present: true, absence: null });
    expect(after.corrections).toEqual([
      expect.objectContaining({
        reason: ATTENDANCE_AUTO_REASONS.presentOnAbsence,
        before: { present: false, hours: 0, taskId: null, absence: UNJUSTIFIED_FULL },
        after: expect.objectContaining({ present: true, absence: null }),
      }),
    ]);

    const half = { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF };
    const other = await aCompany();
    await other.put({ present: true, hours: 4, absence: half });
    expect((await other.put({ present: true, hours: 4 })).statusCode).toBe(200);
    expect(await other.read()).toMatchObject({ present: true, absence: half, corrections: [] });
  });

  it('changes a leave only with the version read: 409 on `absence` without it, taken with it', async () => {
    const c = await aCompany();
    await c.put({ present: false, absence: PAID_FULL });
    const { updatedAt } = await c.read();

    // Taken off, unjustified, another kind, another part: each a change.
    for (const absence of [null, UNJUSTIFIED_FULL, { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL }, { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF }]) {
      staleOnAbsence(await c.put({ present: false, absence }));
      staleOnAbsence(await c.put({ present: false, absence, expectedUpdatedAt: '2000-01-01T00:00:00.000Z' }));
    }
    expect(await c.read()).toMatchObject({ absence: PAID_FULL, updatedAt });
    // The same leave sent again changes nothing: no version needed.
    expect((await c.put({ present: false, absence: PAID_FULL })).statusCode).toBe(200);
    const { updatedAt: again } = await c.read();

    expect((await c.put({ present: false, absence: null, expectedUpdatedAt: again })).statusCode).toBe(200);
    expect(await c.read()).toMatchObject({ present: false, absence: null });
  });

  it('lets « Present » take a whole-day leave off only with the version read — traced then', async () => {
    const c = await aCompany();
    await c.put({ present: false, absence: PAID_FULL });
    staleOnAbsence(await c.put({ present: true }));
    expect(await c.read()).toMatchObject({ present: false, absence: PAID_FULL });

    const { updatedAt } = await c.read();
    expect((await c.put({ present: true, expectedUpdatedAt: updatedAt })).statusCode).toBe(200);
    const after = await c.read();
    expect(after).toMatchObject({ present: true, absence: null });
    expect(after.corrections[0]).toMatchObject({ before: { absence: PAID_FULL }, after: { absence: null } });
  });

  it('traces a whole day of absence « Present » takes off by saying `null`, as when it is left out', async () => {
    const c = await aCompany();
    await c.put({ present: false, absence: UNJUSTIFIED_FULL });
    expect((await c.put({ present: true, absence: null })).statusCode).toBe(200);
    const after = await c.read();
    expect(after).toMatchObject({ present: true, absence: null });
    expect(after.corrections).toEqual([expect.objectContaining({ reason: ATTENDANCE_AUTO_REASONS.presentOnAbsence, before: expect.objectContaining({ absence: UNJUSTIFIED_FULL }) })]);
  });

  it('keeps the leave of a validated day too, reason or not: only the version read takes it off', async () => {
    const c = await aCompany();
    await c.put({ present: false, absence: PAID_FULL });
    expect((await c.validate()).statusCode).toBeLessThan(300);
    expect((await c.put({ present: true })).statusCode).toBe(400);
    staleOnAbsence(await c.put({ present: true, reason: 'Il est venu' }));
    const { updatedAt } = await c.read();
    expect((await c.put({ present: true, reason: 'Il est venu', expectedUpdatedAt: updatedAt })).statusCode).toBe(200);
    const after = await c.read();
    expect(after).toMatchObject({ present: true, absence: null });
    expect(after.corrections).toEqual([expect.objectContaining({ reason: 'Il est venu', before: expect.objectContaining({ absence: PAID_FULL }) })]);
  });

  it('asks why of a tap that waited for the day’s validation, and validates what a tap had written first', async () => {
    const waiting = (count: number) =>
      vi.waitFor(
        async () => {
          const [row] = await h.base.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%timesheets%'`;
          expect(row!.n).toBe(count);
        },
        { timeout: 5_000, interval: 20 },
      );
    /** Both wait for Hedi's row, `first` ahead: the database lets them in, in that order. */
    const inTurn = async <A, B>(c: { hedi: { id: string } }, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> => {
      let sent: [Promise<A>, Promise<B>] | undefined;
      await h.base.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "public"."timesheets" WHERE "worker_id" = ${c.hedi.id}::uuid FOR UPDATE`;
          const one = first();
          await waiting(1);
          const two = second();
          await waiting(2);
          sent = [one, two];
        },
        { timeout: 15_000 },
      );
      return Promise.all(sent!);
    };

    const late = await aCompany();
    await late.put({ present: true });
    const [validated, tap] = await inTurn(late, async () => late.validate(), async () => late.put({ present: false }));
    expect(validated.statusCode).toBeLessThan(300);
    expect([tap.statusCode, (tap.json() as { errors: { field: string }[] }).errors[0]!.field]).toEqual([400, 'reason']);
    expect(await late.read()).toMatchObject({ present: true, corrections: [] });

    const early = await aCompany();
    await early.put({ present: true });
    const [written, closed] = await inTurn(early, async () => early.put({ present: false }), async () => early.validate());
    expect([written.statusCode, closed.statusCode < 300]).toEqual([200, true]);
    expect(await early.read()).toMatchObject({ present: false, corrections: [] });
    const { validatedAt } = await h.base.timesheet.findFirstOrThrow({ where: { workerId: early.hedi.id } });
    expect(validatedAt).not.toBeNull();
  });

  it('refuses a whole day of absence with « Present », and an absence that is not one', async () => {
    const c = await aCompany();
    const both = await c.put({ present: true, absence: PAID_FULL });
    expect(both.statusCode).toBe(400);
    expect((both.json() as { errors: unknown }).errors).toEqual([{ field: 'absence', code: 'attendance.errors.absenceWhilePresent', message: expect.any(String) }]);

    expect((await c.put({ present: false, absence: { kind: 'holiday', part: 'full' } })).statusCode).toBe(400);
    expect((await c.put({ present: false, absence: PAID_FULL, expectedUpdatedAt: 'hier' })).statusCode).toBe(400);
    expect(await c.read()).toMatchObject({ present: null });
  });

  it('holds both sides of a correction to the roll call’s rules — a row from before absences stays valid', async () => {
    const c = await aCompany();
    await c.put({ present: false });
    const timesheet = await h.base.timesheet.findFirstOrThrow({ where: { workerId: c.hedi.id } });
    /** A correction row written straight to the table: the day before and after, and absence columns as given. */
    const insert = (day: { previousPresent: boolean; present: boolean }, absences: Record<string, string> = {}) => {
      const columns = Object.keys(absences).map((name) => `, "${name}"`).join('');
      const values = Object.values(absences).map((value) => `, '${value}'`).join('');
      return h.base.$executeRawUnsafe(
        `INSERT INTO "public"."timesheet_corrections"
           ("id", "organization_id", "timesheet_id", "corrected_by_id", "corrected_by_label", "previous_present", "previous_hours", "present", "hours", "reason"${columns})
         VALUES ('${randomUUID()}', '${c.organizationId}', '${timesheet.id}', '${randomUUID()}', 'x', ${day.previousPresent}, 0, ${day.present}, 0, 'r'${values})`,
      );
    };
    const refused = async (day: { previousPresent: boolean; present: boolean }, absences: Record<string, string>, constraint: string) => {
      const error = await insert(day, absences).then(() => null, (e: unknown) => String(e));
      expect(error).toContain(constraint);
    };
    const absent = { previousPresent: false, present: false };

    // Written before absences were typed: no absence on either side.
    await expect(insert(absent)).resolves.toBe(1);
    await expect(insert(absent, { previous_absence: 'paid_leave', previous_absence_part: 'full', absence: 'unjustified', absence_part: 'half' })).resolves.toBe(1);
    await refused(absent, { previous_absence: 'paid_leave' }, 'ck_timesheet_corrections_previous_absence_part');
    await refused({ previousPresent: true, present: false }, { previous_absence: 'paid_leave', previous_absence_part: 'full' }, 'ck_timesheet_corrections_previous_absence_full');
    await refused(absent, { absence_part: 'half' }, 'ck_timesheet_corrections_absence_part');
    await refused({ previousPresent: false, present: true }, { absence: 'unjustified', absence_part: 'full' }, 'ck_timesheet_corrections_absence_full');
  });

  it('holds a second write to the day until the first is decided and written', async () => {
    const c = await aCompany();
    await c.put({ present: false, absence: UNJUSTIFIED_FULL });
    const repository = new AttendanceRepository(h.prisma);
    const key = { organizationId: c.organizationId, worksiteId: c.site.id, workerId: c.hedi.id, date: DAY };
    const row = { ...key, present: false, hours: 0, taskId: null, payMode: null, rate: null };
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const seen: string[] = [];

    // The first holds the row as `record` does, for as long as the test needs: `decide` itself waits for nothing.
    const first = h.base.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "public"."timesheets" WHERE "worker_id" = ${c.hedi.id}::uuid AND "worksite_id" = ${c.site.id}::uuid FOR UPDATE`;
      seen.push('first decides');
      await held;
      await tx.timesheet.updateMany({ where: { workerId: c.hedi.id, worksiteId: c.site.id }, data: { absence: PAID_FULL.kind, absencePart: PAID_FULL.part } });
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = h.as(c.organizationId, () =>
      repository.record(key, (day) => {
        seen.push(`second sees ${day?.absence?.kind}`);
        return { row: { ...row, absence: day!.absence } };
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(seen).toEqual(['first decides']);
    release();
    await Promise.all([first, second]);

    // The second decided on the first's leave, not on the day both had read.
    expect(seen).toEqual(['first decides', 'second sees paid_leave']);
    expect(await c.read()).toMatchObject({ absence: PAID_FULL });
  });

  describe('the version read', () => {
    const staleOnVersion = (response: { statusCode: number; json(): unknown }) => {
      expect(response.statusCode).toBe(409);
      expect((response.json() as { errors: unknown }).errors).toEqual([{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message: expect.any(String) }]);
    };
    const written = (response: { statusCode: number; json(): unknown }) => {
      expect(response.statusCode).toBe(200);
      return (response.json() as IAttendanceDay).recordedUpdatedAt!;
    };

    it('lets an old tap replace nothing: refused, then taken with the version the API wrote', async () => {
      const c = await aCompany();
      const first = written(await c.put({ present: true, expectedUpdatedAt: null }));
      expect((await c.read()).updatedAt).toBe(first);
      const second = written(await c.put({ present: true, hours: 5, expectedUpdatedAt: first }));
      expect(second).not.toBe(first);
      for (const expectedUpdatedAt of [first, null]) {
        staleOnVersion(await c.put({ present: false, expectedUpdatedAt }));
      }
      expect(await c.read()).toMatchObject({ present: true, hours: 5, updatedAt: second });
      // « Replace », after one more correction: refused again.
      const third = written(await c.put({ present: true, hours: 6 }));
      staleOnVersion(await c.put({ present: false, expectedUpdatedAt: second }));
      written(await c.put({ present: false, expectedUpdatedAt: third }));
      expect(await c.read()).toMatchObject({ present: false });
    });

    it('answers no version of an absence the request neither named nor read: the next tap is told', async () => {
      const c = await aCompany();
      // The phone read nothing; the office then sets a leave; the two taps kept on the phone leave in turn.
      await c.put({ present: false, absence: PAID_FULL });
      const { updatedAt } = await c.read();
      for (const version of [{ expectedUpdatedAt: null }, {}]) {
        const first = await c.put({ present: false, ...version });
        expect(first.statusCode).toBe(200);
        expect(first.json()).not.toHaveProperty('recordedUpdatedAt');
        staleOnAbsence(await c.put({ present: true, ...version }));
      }
      expect(await c.read()).toMatchObject({ present: false, absence: PAID_FULL, updatedAt, corrections: [] });

      // Read, or named: its version is the caller's to have.
      expect(written(await c.put({ present: false, expectedUpdatedAt: updatedAt }))).toBe(updatedAt);
      expect(written(await c.put({ present: false, absence: PAID_FULL }))).toBe(updatedAt);

      // Half a day kept under a change that is written: the same.
      const other = await aCompany();
      await other.put({ present: true, hours: 4, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF } });
      const changed = await other.put({ present: true, hours: 3 });
      expect(changed.statusCode).toBe(200);
      expect(changed.json()).not.toHaveProperty('recordedUpdatedAt');
    });

    it('refuses a version where nothing is recorded, and one that is not a time', async () => {
      const c = await aCompany();
      staleOnVersion(await c.put({ present: true, expectedUpdatedAt: '2026-11-20T09:00:00.000Z' }));
      expect((await c.put({ present: true, expectedUpdatedAt: 'hier' })).statusCode).toBe(400);
      expect(await c.read()).toMatchObject({ present: null, updatedAt: null });
    });

    it('writes nothing for the same sent again, its answer lost: 200, the row’s version', async () => {
      const c = await aCompany();
      const tap = { present: true, hours: 5, expectedUpdatedAt: null };
      const first = written(await c.put(tap));
      expect(written(await c.put(tap))).toBe(first);
      expect(written(await c.put({ present: true, hours: 5 }))).toBe(first);
      expect((await c.read()).updatedAt).toBe(first);
      expect(await h.base.timesheet.count({ where: { workerId: c.hedi.id } })).toBe(1);
    });

    it('writes one of two sent at once on the same version, when they differ; both answer 200 when they agree', async () => {
      const c = await aCompany();
      const sent = async (expectedUpdatedAt: string | null, hours: readonly [number, number]) => {
        const replies = await atOnce(hours.map((one) => () => c.put({ present: true, hours: one, expectedUpdatedAt })));
        return replies.map((settled, index) => {
          if (settled.status === 'rejected') {
            throw settled.reason;
          }
          return { reply: settled.value, hours: hours[index]! };
        });
      };
      let version: string | null = null;
      for (let round = 0; round < ROUNDS; round += 1) {
        const replies = await sent(version, round % 2 === 0 ? [4, 5] : [6, 7]);
        expect(replies.map((one) => one.reply.statusCode).sort()).toEqual([200, 409]);
        const won = replies.find((one) => one.reply.statusCode === 200)!;
        staleOnVersion(replies.find((one) => one.reply.statusCode === 409)!.reply);
        version = written(won.reply);
        expect(await c.read()).toMatchObject({ hours: won.hours, updatedAt: version });
      }
      const same = await sent(version, [3, 3]);
      const versions = same.map((one) => written(one.reply));
      expect(new Set(versions).size).toBe(1);
      expect(await c.read()).toMatchObject({ hours: 3, updatedAt: versions[0] });
    });
  });
});
