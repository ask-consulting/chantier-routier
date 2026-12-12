import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, PayMode, UserRole } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { AttendancePort, WorkerDayRow } from '../domain/ports/attendance.port';
import { GetWorkerAttendanceMonthHandler } from './attendance.handlers';
import { GetWorkerAttendanceMonthQuery } from './attendance.messages';

const port = {
  worksiteExists: vi.fn(),
  findWorksiteWorker: vi.fn(),
  findWorkerDays: vi.fn(),
};
const handler = new GetWorkerAttendanceMonthHandler(port as unknown as AttendancePort);
const FOREMAN = { id: 'u', grant: baseGrant(UserRole.FOREMAN, ['ws']) };
const HEDI = { workerId: 'w', workerName: 'Hedi Jaziri', qualification: 'Manœuvre', onWorksiteFrom: '2026-11-30' };

const day = (date: string, over: Partial<WorkerDayRow> = {}): WorkerDayRow => ({
  date,
  present: true,
  hours: 8,
  absence: null,
  task: { id: 't', label: 'Couche de base' },
  validated: true,
  payMode: PayMode.DAY,
  rate: 60_000,
  ...over,
});

describe('a worker’s month on a worksite', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    port.worksiteExists.mockResolvedValue(true);
    port.findWorksiteWorker.mockResolvedValue(HEDI);
    port.findWorkerDays.mockResolvedValue([
      day('2026-12-01'),
      day('2026-12-02', { present: false, hours: 0, task: null, payMode: null, rate: null }),
      day('2026-12-03', { hours: 4, validated: false }),
      day('2026-12-04', { payMode: PayMode.TASK, rate: 900_000 }),
    ]);
  });

  it('gives the days of the month, nothing of the rates — and the amounts only when asked for', async () => {
    const month = await handler.execute(new GetWorkerAttendanceMonthQuery(FOREMAN, 'ws', 'w', '2026-12', false));

    expect(port.findWorkerDays).toHaveBeenCalledWith('ws', 'w', '2026-12-01', '2026-12-31');
    expect(month).toEqual({
      ...HEDI,
      worksiteId: 'ws',
      month: '2026-12',
      days: [
        { date: '2026-12-01', present: true, absence: null, task: { id: 't', label: 'Couche de base' }, validated: true, hours: 8, extraHours: 0 },
        { date: '2026-12-02', present: false, absence: null, task: null, validated: true, hours: 0, extraHours: 0 },
        { date: '2026-12-03', present: true, absence: null, task: { id: 't', label: 'Couche de base' }, validated: false, hours: 4, extraHours: 0 },
        { date: '2026-12-04', present: true, absence: null, task: { id: 't', label: 'Couche de base' }, validated: true, hours: 8, extraHours: 0 },
      ],
    });
    expect(JSON.stringify(month)).not.toMatch(/rate|payMode|pay/);

    const paid = await handler.execute(new GetWorkerAttendanceMonthQuery(FOREMAN, 'ws', 'w', '2026-12', true));
    expect(paid.pay).toEqual({ total: 60_000 + 30_000, daysByTask: 1 });
  });

  it('counts the hours past the normal day by the pay’s own rule, validated or not; an absent day has none', async () => {
    port.findWorkerDays.mockResolvedValueOnce([day('2026-12-07', { hours: 10.5 }), day('2026-12-08', { hours: 9, validated: false }), day('2026-12-09', { present: false, hours: 3 })]);
    const month = await handler.execute(new GetWorkerAttendanceMonthQuery(FOREMAN, 'ws', 'w', '2026-12', false));
    expect(month.days.map(({ hours, extraHours }) => [hours, extraHours])).toEqual([
      [10.5, 2.5],
      [9, 1],
      [0, 0],
    ]);
  });

  it('does not find a worker the worksite never had, nor a worksite the caller does not reach', async () => {
    port.findWorksiteWorker.mockResolvedValue(null);
    await expect(handler.execute(new GetWorkerAttendanceMonthQuery(FOREMAN, 'ws', 'w', '2026-12', true))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );

    port.findWorksiteWorker.mockResolvedValue(HEDI);
    await expect(handler.execute(new GetWorkerAttendanceMonthQuery(FOREMAN, 'other-ws', 'w', '2026-12', true))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    port.worksiteExists.mockResolvedValue(false);
    await expect(handler.execute(new GetWorkerAttendanceMonthQuery(FOREMAN, 'ws', 'w', '2026-12', true))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    expect(port.findWorkerDays).not.toHaveBeenCalled();
  });
});
