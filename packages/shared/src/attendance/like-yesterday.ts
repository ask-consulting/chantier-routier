/**
 * « Comme hier » at the roll call (docs/02 §3.4: the roll call starts from the
 * day before), shared by the web and the phone so both fill in the same rows.
 */

/** How far back « comme hier » looks: the bound of everything kept on the phone. */
export const LOOK_BACK_DAYS = 7;

/** What « comme hier » reads of a day: who was there, on what — an `IAttendanceDay` or the phone's kept copy. */
export interface LikeYesterdayDay {
  date: string;
  entries: readonly {
    workerId: string;
    present: boolean | null;
    taskId?: string | null;
    /** The worker's tasks that day. */
    tasks: readonly { id: string }[];
  }[];
}

/** The days before `date`, nearest first: yesterday, the day before… */
export function daysBefore(date: string, count: number = LOOK_BACK_DAYS): string[] {
  const [year, month, day] = date.split('-').map(Number);
  const at = Date.UTC(year!, month! - 1, day!);
  return Array.from({ length: count }, (_, back) => new Date(at - (back + 1) * 86_400_000).toISOString().slice(0, 10));
}

/** A day someone was present on: the one « comme hier » starts from — a Sunday, a day off, skipped. */
export const worked = <T extends LikeYesterdayDay>(day: T | null): day is T =>
  day !== null && day.entries.some((entry) => entry.present === true);

export interface LikeYesterdayTap {
  workerId: string;
  /** The day's task, when it is still one of the worker's today; left to the API otherwise. */
  taskId?: string;
}

/**
 * What « comme hier » fills in: everyone present on the source day, still
 * expected today, not yet tapped today — neither in what the API kept nor
 * in the queue. Nobody is ever overwritten; the absent stay to be tapped:
 * they are the differences.
 *
 * Today unknown (offline, the day never read): only those not already in
 * the queue — whether they are still expected cannot be told — and without
 * a task: yesterday's may no longer be theirs, and a task refused would
 * refuse the whole row. The API takes their task then.
 */
export function likeYesterday(source: LikeYesterdayDay, today: LikeYesterdayDay | null, queued: ReadonlySet<string>): LikeYesterdayTap[] {
  const expected = today ? new Map(today.entries.map((entry) => [entry.workerId, entry])) : null;
  return source.entries.flatMap((entry) => {
    if (entry.present !== true || queued.has(entry.workerId)) {
      return [];
    }
    if (!expected) {
      return [{ workerId: entry.workerId }];
    }
    const now = expected.get(entry.workerId);
    if (!now || now.present !== null) {
      return [];
    }
    return [entry.taskId && now.tasks.some((task) => task.id === entry.taskId) ? { workerId: entry.workerId, taskId: entry.taskId } : { workerId: entry.workerId }];
  });
}
