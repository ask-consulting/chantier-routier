import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, DEFAULT_WORK_HOURS, IRecordAttendance, PayMode, Permission, UserRole } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  AttendanceDayLockedException,
  AttendanceInFutureException,
  CorrectionReasonRequiredException,
  EmptyRollCallException,
  RollCallNotForWorkersException,
  TaskNotForWorkerException,
} from '../domain/exceptions/attendance.exceptions';
import type { DayRow, RosterRow } from '../domain/ports/attendance.port';
import { assembleDay } from './attendance-day';
import {
  GetAttendanceDayHandler,
  RecordAttendanceHandler,
  ValidateAttendanceDayHandler,
} from './attendance.handlers';
import {
  GetAttendanceDayQuery,
  RecordAttendanceCommand,
  ValidateAttendanceDayCommand,
  Caller,
} from './attendance.messages';

const port = {
  worksiteExists: vi.fn(),
  findRoster: vi.fn(),
  findDay: vi.fn(),
  record: vi.fn(),
  validateDay: vi.fn(),
  findRateHistory: vi.fn(),
  findWorksiteWorker: vi.fn(),
  findWorkerDays: vi.fn(),
};

const DAY = '2026-11-20';
const FOREMAN = {
  id: 'u-foreman',
  grant: baseGrant(UserRole.FOREMAN, ['ws']),
  email: 'chef@chantia.test',
};
const ADMIN = { id: 'u-admin', grant: baseGrant(UserRole.ADMIN, 'all') };

/**
 * Karim on one task that day; Sami on two; Hedi on a task that ended last
 * month; Nabil, the driver, attached to the worksite on no task.
 */
const ROSTER: RosterRow[] = [
  { workerId: 'nabil', workerName: 'Nabil Ayari', qualification: 'Chauffeur', tasks: [] },
  {
    workerId: 'karim',
    workerName: 'Karim Ben Salah',
    qualification: 'Chef',
    tasks: [{ id: 'base', label: 'Couche de base', plannedStart: '2026-11-01', plannedEnd: '2026-11-30' }],
  },
  {
    workerId: 'sami',
    workerName: 'Sami Gharbi',
    qualification: 'Maçon',
    tasks: [
      { id: 'base', label: 'Couche de base', plannedStart: '2026-11-01', plannedEnd: '2026-11-30' },
      { id: 'bordures', label: 'Bordures', plannedStart: '2026-11-15', plannedEnd: '2026-12-10' },
    ],
  },
  {
    workerId: 'hedi',
    workerName: 'Hedi Jaziri',
    qualification: null,
    tasks: [{ id: 'fouilles', label: 'Fouilles', plannedStart: '2026-10-01', plannedEnd: '2026-10-31' }],
  },
];

const row = (over: Partial<DayRow>): DayRow => ({
  workerId: 'karim',
  workerName: 'Karim Ben Salah',
  qualification: 'Chef',
  present: true,
  hours: 8,
  taskId: 'base',
  validatedAt: null,
  validatedById: null,
  corrections: [],
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  port.worksiteExists.mockResolvedValue(true);
  port.findRoster.mockResolvedValue(ROSTER);
  port.findDay.mockResolvedValue([]);
  // 128 DT a day since November, raised to 140 DT from 1 December.
  port.findRateHistory.mockResolvedValue([
    { payMode: PayMode.DAY, rate: 128_000, effectiveFrom: '2026-11-01' },
    { payMode: PayMode.DAY, rate: 140_000, effectiveFrom: '2026-12-01' },
  ]);
});

describe('the roll call of a day', () => {
  const handler = new GetAttendanceDayHandler(port);
  const read = (caller: Caller = FOREMAN) => handler.execute(new GetAttendanceDayQuery(caller, 'ws', DAY));

  it('lists everybody assigned, untapped, with the task the day would be costed on', async () => {
    const day = await read();

    expect(day).toMatchObject({ worksiteId: 'ws', date: DAY, validatedAt: null });
    expect(day.entries.map((entry) => [entry.workerName, entry.present, entry.taskId])).toEqual([
      ['Hedi Jaziri', null, 'fouilles'],
      ['Karim Ben Salah', null, 'base'],
      ['Nabil Ayari', null, null],
      ['Sami Gharbi', null, null],
    ]);
    expect(day.entries[3]?.tasks.map((task) => task.id)).toEqual(['base', 'bordures']);
    // The worksite's own crew: on the roll call, with no task to pick from.
    expect(day.entries[2]?.tasks).toEqual([]);
  });

  it('shows what was recorded, and keeps somebody since taken off every task', async () => {
    port.findDay.mockResolvedValue([
      row({ present: false, hours: 0, taskId: null }),
      row({ workerId: 'walid', workerName: 'Walid Mejri', qualification: null }),
    ]);

    const day = await read();

    expect(day.entries.find((entry) => entry.workerId === 'karim')).toMatchObject({
      present: false,
      hours: 0,
      taskId: null,
    });
    expect(day.entries.find((entry) => entry.workerId === 'walid')).toMatchObject({
      present: true,
      tasks: [],
    });
  });

  it('gives each worker the corrections made to their day', async () => {
    const correction = {
      id: 'c',
      correctedById: 'u',
      correctedBy: 'conducteur@chantia.test',
      correctedAt: '2026-11-20T18:40:00.000Z',
      reason: 'Oubli',
      before: { present: true, hours: 8, taskId: 'base' },
      after: { present: false, hours: 0, taskId: null },
    };
    port.findDay.mockResolvedValue([row({ corrections: [correction] })]);

    const day = await read();

    expect(day.entries.find((entry) => entry.workerId === 'karim')?.corrections).toEqual([correction]);
    expect(day.entries.find((entry) => entry.workerId === 'sami')?.corrections).toEqual([]);
  });

  it('says who validated the day, and when', async () => {
    const at = new Date('2026-11-20T17:00:00.000Z');
    port.findDay.mockResolvedValue([row({ validatedAt: at, validatedById: 'u-foreman' })]);

    expect(await read()).toMatchObject({ validatedAt: at.toISOString(), validatedBy: 'u-foreman' });
  });

  it('is reached through an access covering the worksite — anybody else gets nothing', async () => {
    const elsewhere = { ...FOREMAN, grant: baseGrant(UserRole.FOREMAN, ['other']) };
    await expect(read(elsewhere)).rejects.toThrow(ResourceNotFoundException);
    await expect(read(ADMIN)).resolves.toBeTruthy();

    port.worksiteExists.mockResolvedValue(false);
    await expect(read(ADMIN)).rejects.toThrow(ResourceNotFoundException);
  });

  it('is not taken by whoever may not manage the timesheets there', async () => {
    // Reads and records hours, never manages them: what the Ouvrier profile held.
    const records = { accesses: [{ permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD], allWorksites: false, worksiteIds: ['ws'] }] };
    await expect(read({ id: 'u', grant: records })).rejects.toThrow(
      RollCallNotForWorkersException,
    );
  });
});

describe('tapping a worker', () => {
  const accounts = {
    activeNames: vi.fn(async (ids: readonly string[]) =>
      [{ id: 'u-foreman', firstName: 'Amel', lastName: 'Ben Salah' }].filter((account) => ids.includes(account.id)),
    ),
  };
  const handler = new RecordAttendanceHandler(port, accounts);
  const record = (
    workerId: string,
    data: IRecordAttendance,
    options: { date?: string; mayCorrect?: boolean } = {},
  ) =>
    handler.execute(
      new RecordAttendanceCommand(
        FOREMAN,
        'org',
        'ws',
        options.date ?? DAY,
        workerId,
        data,
        options.mayCorrect ?? false,
      ),
    );

  it('records the present for a full day, on the only task they are on', async () => {
    await record('karim', { present: true });

    expect(port.record).toHaveBeenCalledWith({
      organizationId: 'org',
      worksiteId: 'ws',
      workerId: 'karim',
      date: DAY,
      present: true,
      hours: DEFAULT_WORK_HOURS,
      taskId: 'base',
      payMode: PayMode.DAY,
      rate: 128_000,
    }, undefined);
    // The day's rate comes from the task's history, not the worksite's.
    expect(port.findRateHistory).toHaveBeenCalledWith('karim', 'ws', 'base');
  });

  it('freezes the rate in force on the day — a raise dated later does not reach it', async () => {
    await record('karim', { present: true });
    await record('karim', { present: true }, { date: '2026-12-01' });

    expect(port.record.mock.calls.map((call) => call[0].rate)).toEqual([128_000, 140_000]);
  });

  it('freezes no rate from a line out of bounds — copied from an old hourly rate: the day is at no rate', async () => {
    port.findRateHistory.mockResolvedValue([
      { payMode: PayMode.HOUR, rate: 18_500, effectiveFrom: '2026-01-01' },
      { payMode: PayMode.HOUR, rate: 2_000_000_000, effectiveFrom: '2026-11-01' },
    ]);
    await record('karim', { present: true });
    await record('karim', { present: true }, { date: '2026-10-31' });

    // Not the older line in its place: no rate, to set again.
    expect(port.record.mock.calls.map((call) => [call[0].payMode, call[0].rate])).toEqual([
      [null, null],
      [PayMode.HOUR, 18_500],
    ]);
  });

  it('freezes no rate on an absence', async () => {
    await record('karim', { present: false });

    expect(port.record.mock.calls[0]?.[0]).toMatchObject({ payMode: null, rate: null });
    expect(port.findRateHistory).not.toHaveBeenCalled();
  });

  it('pays a day on the worksite from the worksite’s history', async () => {
    await record('nabil', { present: true });

    expect(port.findRateHistory).toHaveBeenCalledWith('nabil', 'ws', null);
  });

  it('records the day without a rate when there is no history at all', async () => {
    port.findRateHistory.mockResolvedValue([]);
    await record('karim', { present: true });

    expect(port.record.mock.calls[0]?.[0]).toMatchObject({ payMode: null, rate: null });
  });

  it('leaves the task open when there are several, and takes the one picked', async () => {
    await record('sami', { present: true, hours: 4 });
    await record('sami', { present: true, taskId: 'bordures' });

    expect(port.record.mock.calls.map((call) => [call[0].hours, call[0].taskId])).toEqual([
      [4, null],
      [DEFAULT_WORK_HOURS, 'bordures'],
    ]);
  });

  it('puts the worksite’s own crew on the worksite itself, a general cost', async () => {
    await record('nabil', { present: true });

    expect(port.record.mock.calls[0]?.[0]).toMatchObject({ workerId: 'nabil', taskId: null, hours: 8 });
  });

  it('takes « no task » as a choice, even for a worker who has one', async () => {
    await record('karim', { present: true, taskId: null });

    expect(port.record.mock.calls[0]?.[0]).toMatchObject({ workerId: 'karim', taskId: null });
  });

  it('records the absent with no hours and no task', async () => {
    await record('karim', { present: false, hours: 8, taskId: 'base' });

    expect(port.record.mock.calls[0]?.[0]).toMatchObject({ present: false, hours: 0, taskId: null });
  });

  it('refuses a task the worker is not on', async () => {
    await expect(record('karim', { present: true, taskId: 'bordures' })).rejects.toThrow(
      TaskNotForWorkerException,
    );
  });

  it('refuses somebody neither assigned nor already recorded', async () => {
    await expect(record('stranger', { present: true })).rejects.toThrow(ResourceNotFoundException);
  });

  it('still corrects somebody recorded and since taken off every task', async () => {
    port.findDay.mockResolvedValue([row({ workerId: 'walid' })]);
    await record('walid', { present: false });

    expect(port.record.mock.calls[0]?.[0]).toMatchObject({ workerId: 'walid', present: false });
  });

  it('refuses a day still to come', async () => {
    await expect(record('karim', { present: true }, { date: '2999-01-01' })).rejects.toThrow(
      AttendanceInFutureException,
    );
  });

  it('takes today’s roll call from midnight in Tunis, still the day before in UTC — and not tomorrow’s', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-04T23:30:00.000Z') });
    try {
      await record('karim', { present: true }, { date: '2026-12-05' });
      expect(port.record).toHaveBeenCalledTimes(1);
      await expect(record('karim', { present: true }, { date: '2026-12-06' })).rejects.toThrow(AttendanceInFutureException);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses to change a validated day, unless the caller may correct it', async () => {
    port.findDay.mockResolvedValue([row({ validatedAt: new Date('2026-11-20T17:00:00.000Z') })]);

    await expect(record('karim', { present: false, reason: 'Oubli' })).rejects.toThrow(
      AttendanceDayLockedException,
    );
    await record('karim', { present: false, reason: 'Oubli' }, { mayCorrect: true });
    expect(port.record).toHaveBeenCalledTimes(1);
  });

  describe('correcting a validated day', () => {
    const correct = (data: { present: boolean; reason?: string; taskId?: string | null }) =>
      record('karim', data, { mayCorrect: true });

    beforeEach(() => {
      port.findDay.mockResolvedValue([row({ validatedAt: new Date('2026-11-20T17:00:00.000Z') })]);
    });

    it('wants a reason — blanks are not one', async () => {
      await expect(correct({ present: false })).rejects.toThrow(CorrectionReasonRequiredException);
      await expect(correct({ present: false, reason: '   ' })).rejects.toThrow(
        CorrectionReasonRequiredException,
      );
      expect(port.record).not.toHaveBeenCalled();
    });

    it('keeps who corrected, why, and what the day said before', async () => {
      await correct({ present: false, reason: '  Absent, oublié le matin  ' });

      expect(port.record.mock.calls[0]?.[1]).toEqual({
        correctedById: 'u-foreman',
        correctedByLabel: 'Amel Ben Salah',
        reason: 'Absent, oublié le matin',
        before: { present: true, hours: 8, taskId: 'base' },
      });
    });

    it('leaves no trace when the tap changes nothing', async () => {
      await correct({ present: true, reason: 'Vérifié' });

      expect(port.record).toHaveBeenCalledTimes(1);
      expect(port.record.mock.calls[0]?.[1]).toBeUndefined();
    });

    it('takes a worker with no row yet as absent before', async () => {
      port.findDay.mockResolvedValue([
        row({ workerId: 'sami', validatedAt: new Date('2026-11-20T17:00:00.000Z') }),
      ]);
      await correct({ present: true, reason: 'Arrivé en retard' });

      expect(port.record.mock.calls[0]?.[1]?.before).toEqual({ present: false, hours: 0, taskId: null });
    });
  });

  it('needs no reason on a day not yet validated', async () => {
    await record('karim', { present: true });
    expect(port.record.mock.calls[0]?.[1]).toBeUndefined();
  });
});

describe('validating the day', () => {
  const handler = new ValidateAttendanceDayHandler(port);
  const validate = (date = DAY) =>
    handler.execute(new ValidateAttendanceDayCommand(FOREMAN, 'org', 'ws', date));

  it('records the untapped as absent, then locks the day under the validator', async () => {
    port.findDay.mockResolvedValue([row({})]);

    await validate();

    expect(port.validateDay).toHaveBeenCalledWith('org', 'ws', DAY, 'u-foreman', [
      'nabil',
      'sami',
      'hedi',
    ]);
  });

  it('changes nothing on a day already validated', async () => {
    port.findDay.mockResolvedValue([row({ validatedAt: new Date() })]);
    await validate();
    expect(port.validateDay).not.toHaveBeenCalled();
  });

  it('refuses a day with nobody on it, and a day still to come', async () => {
    port.findRoster.mockResolvedValue([]);
    await expect(validate()).rejects.toThrow(EmptyRollCallException);
    await expect(validate('2999-01-01')).rejects.toThrow(AttendanceInFutureException);
  });
});

describe('assembleDay', () => {
  it('orders the crew by name, the way a roll call is read', () => {
    const day = assembleDay('ws', DAY, [...ROSTER].reverse(), []);
    expect(day.entries.map((entry) => entry.workerName)).toEqual([
      'Hedi Jaziri',
      'Karim Ben Salah',
      'Nabil Ayari',
      'Sami Gharbi',
    ]);
  });
});
