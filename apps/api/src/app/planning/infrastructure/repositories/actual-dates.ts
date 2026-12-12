import { siteToday } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';

type FactSources = Pick<TenantPrismaClient, 'timesheet' | 'quantityEntry' | 'controlCheck' | 'taskCompletion'>;

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * The first day each planning line received a fact (docs/33 §3.3): a day
 * worked on it, a quantity, a control, or its « done » box — by line id, and
 * absent for a line without any. A day and nothing else: not which fact, nor
 * whose, nor how many.
 *
 * One read per source whatever the number of lines, through the tenant filter
 * and bounded to the worksites; `work.steps` counts them. The instants are
 * brought to the site's day after the minimum: a later instant is never on an
 * earlier day, so the day of the first is the first day.
 *
 * Several worksites in one read: each line keeps its own worksite's facts
 * only, so it starts the same day here as on its worksite's page. Asked of the
 * days worked and the quantities; the key of the other two holds the worksite.
 *
 * Not facts: a quantity corrected to 0, and a box taken over from a percentage
 * (docs/27) — by no one, its time is the migration's reckoning.
 */
export async function firstFactDays(
  db: FactSources,
  worksiteIds: readonly string[],
  worksiteOfTask: ReadonlyMap<string, string>,
  taskOfShare: ReadonlyMap<string, string>,
  work: { steps: number } = { steps: 0 },
): Promise<Map<string, string>> {
  const worksiteId = { in: [...worksiteIds] };
  const read = <T>(source: Promise<T>): Promise<T> => {
    work.steps += 1;
    return source;
  };
  const [worked, measured, checked, marked] = await Promise.all([
    read(db.timesheet.groupBy({ by: ['worksiteId', 'taskId'], where: { worksiteId, present: true, taskId: { not: null } }, _min: { date: true } })),
    read(db.quantityEntry.groupBy({ by: ['worksiteId', 'taskContractItemId'], where: { worksiteId, quantity: { gt: 0 } }, _min: { doneOn: true } })),
    read(db.controlCheck.groupBy({ by: ['taskId'], where: { worksiteId }, _min: { checkedAt: true } })),
    read(db.taskCompletion.groupBy({ by: ['taskId'], where: { worksiteId, kind: 'done', byLabel: { not: null } }, _min: { at: true } })),
  ]);
  const first = new Map<string, string>();
  const fact = (taskId: string | null, day: string | null): void => {
    if (taskId && day !== null && day < (first.get(taskId) ?? '9999-12-31')) {
      first.set(taskId, day);
    }
  };
  const own = (taskId: string | null | undefined, on: string): string | null => (taskId && worksiteOfTask.get(taskId) === on ? taskId : null);
  worked.forEach((row) => fact(own(row.taskId, row.worksiteId), row._min.date && dayOf(row._min.date)));
  measured.forEach((row) => fact(own(taskOfShare.get(row.taskContractItemId), row.worksiteId), row._min.doneOn && dayOf(row._min.doneOn)));
  checked.forEach((row) => fact(row.taskId, row._min.checkedAt && siteToday(row._min.checkedAt)));
  marked.forEach((row) => fact(row.taskId, row._min.at && siteToday(row._min.at)));
  return first;
}
