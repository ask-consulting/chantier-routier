import { BadRequestException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole, baseGrant } from '@chantia/shared';
import type { AuthenticatedUser } from '@shared/auth';
import {
  GetAttendanceDayQuery,
  RecordAttendanceCommand,
  ValidateAttendanceDayCommand,
} from '../../application/attendance.messages';
import { ParseDayPipe } from '../dto/attendance.dto';
import { AttendanceController } from './attendance.controller';

const user = (role: UserRole): AuthenticatedUser => ({
  id: 'u',
  organizationId: 'org',
  role,
  grant: baseGrant(role, 'all'),
  external: false,
  email: 'chef@chantia.test',
  displayName: 'Chef',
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
    await controller.record(user(UserRole.FOREMAN), 'ws', 'w', '2026-11-20', { present: true });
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
