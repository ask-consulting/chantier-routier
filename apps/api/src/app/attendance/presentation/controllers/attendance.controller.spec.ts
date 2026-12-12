import { BadRequestException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, UserRole, baseGrant, monthOf } from '@chantia/shared';
import type { AuthenticatedUser } from '@shared/auth';
import {
  GetAttendanceDayQuery,
  GetWorkerAttendanceMonthQuery,
  RecordAttendanceCommand,
  ValidateAttendanceDayCommand,
} from '../../application/attendance.messages';
import { ParseDayPipe, ParseMonthPipe } from '../dto/attendance.dto';
import { AttendanceController, WorkerAttendanceController } from './attendance.controller';

const user = (role: UserRole): AuthenticatedUser => ({
  id: 'u',
  organizationId: 'org',
  role,
  grant: baseGrant(role, 'all'),
  external: false, externalRole: null,
  email: 'chef@chantia.test',
});

describe('the attendance routes', () => {
  const query = vi.fn();
  const command = vi.fn();
  const controller = new AttendanceController(
    { execute: query } as unknown as QueryBus,
    { execute: command } as unknown as CommandBus,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    query.mockResolvedValue({ entries: [] });
  });

  it('reads the day as the caller', async () => {
    await controller.find(user(UserRole.FOREMAN), 'ws', '2026-11-20');
    expect(query).toHaveBeenCalledWith(
      new GetAttendanceDayQuery({ id: 'u', grant: baseGrant(UserRole.FOREMAN, 'all') }, 'ws', '2026-11-20'),
    );
  });

  it('records, then answers with the whole day — correcting only for those who may', async () => {
    command.mockResolvedValue(new Date('2026-11-20T09:00:00.000Z'));
    const day = await controller.record(user(UserRole.FOREMAN), 'ws', 'w', '2026-11-20', { present: true });
    expect(day).toEqual({ entries: [], recordedUpdatedAt: '2026-11-20T09:00:00.000Z' });
    await controller.record(user(UserRole.SITE_MANAGER), 'ws', 'w', '2026-11-20', { present: false });

    expect(command.mock.calls.map((call) => (call[0] as RecordAttendanceCommand).mayCorrect)).toEqual([
      false,
      true,
    ]);
    expect(command.mock.calls[0]?.[0]).toEqual(
      new RecordAttendanceCommand(
        { id: 'u', grant: baseGrant(UserRole.FOREMAN, 'all'), email: 'chef@chantia.test' },
        'org',
        'ws',
        '2026-11-20',
        'w',
        { present: true },
        false,
      ),
    );
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('validates, then answers with the whole day', async () => {
    const day = await controller.validate(user(UserRole.FOREMAN), 'ws', '2026-11-20');
    expect(command).toHaveBeenCalledWith(
      new ValidateAttendanceDayCommand({ id: 'u', grant: baseGrant(UserRole.FOREMAN, 'all') }, 'org', 'ws', '2026-11-20'),
    );
    expect(day).toEqual({ entries: [] });
  });
});

describe('ParseDayPipe', () => {
  const pipe = new ParseDayPipe();

  it('lets a day of the calendar through', () => {
    expect(pipe.transform('2026-11-20')).toBe('2026-11-20');
    expect(pipe.transform('2028-02-29')).toBe('2028-02-29');
  });

  it('refuses what is not a day, or a day that does not exist', () => {
    for (const value of ['20-11-2026', '2026-11-20T00:00', '2026-02-31', '2026-13-01', 'today']) {
      expect(() => pipe.transform(value)).toThrow(BadRequestException);
    }
  });
});

describe('the route of a worker’s month', () => {
  const query = vi.fn();
  const controller = new WorkerAttendanceController({ execute: query } as unknown as QueryBus);
  const caller = (role: UserRole, external = false): AuthenticatedUser => ({
    id: 'u',
    organizationId: 'org',
    role,
    grant: baseGrant(role, ['ws']),
    external,
    externalRole: null,
    email: 'x@chantia.test',
  });
  const withPay = async (user: AuthenticatedUser) => {
    query.mockReset();
    await controller.find(user, user.external, 'ws', 'w', '2026-12');
    return (query.mock.calls[0]?.[0] as GetWorkerAttendanceMonthQuery).withPay;
  };

  const holding = (permissions: Permission[], allWorksites: boolean): AuthenticatedUser => ({
    ...caller(UserRole.WORKER),
    grant: { accesses: [{ permissions, allWorksites, worksiteIds: allWorksites ? [] : ['ws'] }] },
  });

  it('asks for the amounts only for who reads the pay of the whole company, and never for an outside party', async () => {
    expect(await withPay(holding([Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.PAYROLL_READ], true))).toBe(true);
    expect(await withPay({ ...caller(UserRole.ADMIN), grant: baseGrant(UserRole.ADMIN, 'all') })).toBe(true);
    // The worksite's budget is not the pay: a site manager sees no amount here any more.
    expect(await withPay(caller(UserRole.SITE_MANAGER))).toBe(false);
    expect(await withPay(holding([Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.BUDGET_READ], true))).toBe(false);
    // The pay's right on a list of worksites is not the company's.
    expect(await withPay(holding([Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.PAYROLL_READ], false))).toBe(false);
    expect(await withPay(caller(UserRole.FOREMAN))).toBe(false);
    expect(await withPay({ ...holding([Permission.PAYROLL_READ], true), external: true })).toBe(false);
  });
});

describe('ParseMonthPipe', () => {
  const pipe = new ParseMonthPipe();

  it('takes a month of the calendar, and the current month on the site’s clock when left out', () => {
    expect(pipe.transform('2026-11')).toBe('2026-11');
    expect(pipe.transform(undefined)).toBe(monthOf(new Date()));
    expect(pipe.transform('')).toBe(monthOf(new Date()));
  });

  it('refuses anything else: 400, never a query', () => {
    for (const value of ['2026-13', '2026-1', '1999-12', '2101-01', '2026-11-20', 'décembre', '2026-12; drop']) {
      expect(() => pipe.transform(value)).toThrow(BadRequestException);
    }
  });
});
