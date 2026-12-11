import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  ACTIVITY_KINDS,
  ACTIVITY_OPEN,
  ACTIVITY_OUTSIDE_KINDS,
  ACTIVITY_PAGE,
  ACTIVITY_SUBJECT,
  activityForOutside,
  type ActivityKind,
  grantAllows,
  type IAccessGrant,
  type IActivityItem,
  type IActivityItemReceived,
  type IActivityPage,
  isActivityKind,
  Permission,
} from '@chantia/shared';
import { ACCOUNT_NAMES, type AccountNames } from '@shared/accounts/account-names.port';
import { decodeActivityCursor, encodeActivityCursor } from '../domain/activity-cursor';
import { InvalidActivityCursorException, InvalidActivityLimitException } from '../domain/activity.exceptions';
import { ACTIVITY_PORT, type ActivityPort, type ActivityRow } from '../domain/activity.port';

export class GetWorksiteActivityQuery {
  constructor(
    readonly worksiteId: string,
    readonly reader: { id: string; external: boolean; grant: IAccessGrant },
    readonly cursor: string | undefined,
    readonly limit: string | undefined,
  ) {}
}

/** `limit` as asked: a whole number in 1…max, written plainly; absent, the default. */
function limitOf(asked: string | undefined): number {
  if (asked === undefined) {
    return ACTIVITY_PAGE.defaultLimit;
  }
  const limit = /^[1-9]\d{0,2}$/.test(asked) ? Number(asked) : 0;
  if (limit < 1 || limit > ACTIVITY_PAGE.maxLimit) {
    throw new InvalidActivityLimitException();
  }
  return limit;
}

@QueryHandler(GetWorksiteActivityQuery)
export class GetWorksiteActivityHandler implements IQueryHandler<GetWorksiteActivityQuery> {
  constructor(
    @Inject(ACTIVITY_PORT) private readonly events: ActivityPort,
    @Inject(ACCOUNT_NAMES) private readonly accounts: AccountNames,
  ) {}

  /**
   * One page of a worksite's feed (docs/26 §4), its reach already checked
   * (`worksite:read` on it, the guard's 404). An outside reader's kinds are
   * filtered in the query, then each event rebuilt for them
   * (`activityForOutside`). The link to a source only with the right to open
   * it there (`ACTIVITY_OPEN`), worked out once a page; the actors and the
   * workers named by one read each, scoped to the company — never a raw join.
   */
  async execute({ worksiteId, reader, cursor, limit }: GetWorksiteActivityQuery): Promise<IActivityPage> {
    const take = limitOf(limit);
    const before = cursor === undefined ? null : decodeActivityCursor(cursor);
    if (cursor !== undefined && before === null) {
      throw new InvalidActivityCursorException();
    }
    const [rows, trackedSince] = await Promise.all([
      this.events.page(worksiteId, { kinds: reader.external ? ACTIVITY_OUTSIDE_KINDS : null, before, take: take + 1 }),
      this.events.trackedSince(),
    ]);
    const page = rows.slice(0, take);
    const last = page.at(-1);
    // A worker is named only to whoever reads the timesheet there: the others
    // see whose day it was not, and their page reads no worker at all.
    const namesWorkers = grantAllows(reader.grant, Permission.TIMESHEET_READ, worksiteId);
    const workerIds = namesWorkers
      ? page.flatMap((row) => (isActivityKind(row.kind) && ACTIVITY_SUBJECT[row.kind] === 'worker' && row.subjectId ? [row.subjectId] : []))
      : [];
    const [accounts, workers] = await Promise.all([
      this.accounts.names(page.flatMap((row) => (row.actorId ? [row.actorId] : []))),
      this.events.workerNames(workerIds),
    ]);
    const names = new Map(accounts.map(({ id, firstName, lastName }) => [id, `${firstName} ${lastName}`.trim()]));
    const workerNames = new Map(workers.map(({ id, name }) => [id, name]));
    const opens = new Set(ACTIVITY_KINDS.filter((kind) => grantAllows(reader.grant, ACTIVITY_OPEN[kind], worksiteId)));
    const items = page.flatMap((row) => {
      const item = itemOf(row, names, workerNames, opens);
      if (item === null || !reader.external) {
        return item === null ? [] : [item];
      }
      const outside = activityForOutside(item as IActivityItem, reader.id);
      return outside === null ? [] : [outside];
    });
    return { items, nextCursor: rows.length > take && last ? encodeActivityCursor(last) : null, trackedSince };
  }
}

function itemOf(row: ActivityRow, names: ReadonlyMap<string, string>, workers: ReadonlyMap<string, string>, opens: ReadonlySet<ActivityKind>): IActivityItemReceived | null {
  if (!isActivityKind(row.kind)) {
    return null;
  }
  const label = row.actorId ? names.get(row.actorId) : undefined;
  return {
    id: row.id,
    kind: row.kind,
    occurredAt: row.occurredAt.toISOString(),
    actor: row.actorId && label !== undefined ? { id: row.actorId, label } : null,
    task: row.taskId !== null && row.taskLabel !== null ? { id: row.taskId, label: row.taskLabel } : null,
    // A worker is named as now, read by id within the company — never kept in the event.
    subjectLabel: ACTIVITY_SUBJECT[row.kind] === 'worker' ? ((row.subjectId && workers.get(row.subjectId)) ?? null) : row.subjectLabel,
    subjectId: opens.has(row.kind) ? row.subjectId : null,
    params: row.params as IActivityItemReceived['params'],
  };
}

export const ACTIVITY_HANDLERS = [GetWorksiteActivityHandler];
