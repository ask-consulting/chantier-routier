import { deduceTask, IAttendanceDay, IAttendanceEntry, tasksForDay } from '@chantia/shared';
import { DayRow, RosterRow } from '../domain/ports/attendance.port';

/**
 * The roll call of a day, from who is assigned and what was recorded.
 *
 * Everybody assigned to a task of the worksite appears, recorded or not —
 * an unrecorded worker is the line the foreman still has to tap. Somebody
 * recorded and since taken off every task still appears: the day happened.
 * A worker not yet recorded shows the task the day would be costed on.
 */
export function assembleDay(
  worksiteId: string,
  date: string,
  roster: readonly RosterRow[],
  rows: readonly DayRow[],
): IAttendanceDay {
  const recorded = new Map(rows.map((row) => [row.workerId, row]));
  const entries: IAttendanceEntry[] = roster.map((worker) => {
    const tasks = tasksForDay(worker.tasks, date);
    const row = recorded.get(worker.workerId);
    return {
      workerId: worker.workerId,
      workerName: worker.workerName,
      qualification: worker.qualification,
      present: row ? row.present : null,
      hours: row ? row.hours : null,
      absence: row ? row.absence : null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
      taskId: row ? row.taskId : deduceTask(tasks),
      tasks,
      corrections: row?.corrections ?? [],
    };
  });
  const onRoster = new Set(roster.map((worker) => worker.workerId));
  for (const row of rows) {
    if (!onRoster.has(row.workerId)) {
      entries.push({
        workerId: row.workerId,
        workerName: row.workerName,
        qualification: row.qualification,
        present: row.present,
        hours: row.hours,
        absence: row.absence,
        updatedAt: row.updatedAt.toISOString(),
        taskId: row.taskId,
        tasks: [],
        corrections: row.corrections,
      });
    }
  }
  entries.sort((a, b) => a.workerName.localeCompare(b.workerName, 'fr'));

  const validated = rows.find((row) => row.validatedAt !== null);
  return {
    worksiteId,
    date,
    validatedAt: validated?.validatedAt?.toISOString() ?? null,
    validatedBy: validated?.validatedById ?? null,
    entries,
  };
}
