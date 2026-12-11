import { describe, expect, it, vi } from 'vitest';
import { ACTIVITY_OUTSIDE_KINDS, ACTIVITY_PAGE, type IAccessGrant, Permission } from '@chantia/shared';
import { encodeActivityCursor } from '../domain/activity-cursor';
import { InvalidActivityCursorException, InvalidActivityLimitException } from '../domain/activity.exceptions';
import type { ActivityPort, ActivityRow } from '../domain/activity.port';
import { GetWorksiteActivityHandler, GetWorksiteActivityQuery } from './activity.handlers';

const SITE = 'site-1';
const grant = (permissions: Permission[]): IAccessGrant => ({ accesses: [{ permissions, allWorksites: false, worksiteIds: [SITE] }] }) as IAccessGrant;
const row = (id: string, over: Partial<ActivityRow> = {}): ActivityRow => ({
  id,
  kind: 'task.done',
  occurredAt: new Date('2026-12-05T08:00:00.000Z'),
  actorId: 'u-staff',
  taskId: 't1',
  taskLabel: 'Bordures',
  subjectId: 's1',
  subjectLabel: null,
  params: {},
  ...over,
});

function handler(rows: ActivityRow[]) {
  const port = {
    page: vi.fn(async () => rows),
    workerNames: vi.fn(async (ids: readonly string[]) => ids.filter((id) => id !== 'w-gone').map((id) => ({ id, name: `Ouvrier ${id}` }))),
    trackedSince: vi.fn(async () => '2026-12-10'),
  } satisfies ActivityPort;
  const names = { names: vi.fn(async (ids: readonly string[]) => ids.filter((id) => id !== 'u-gone').map((id) => ({ id, firstName: 'Hedi', lastName: id }))) };
  return { port, names, run: new GetWorksiteActivityHandler(port, names) };
}
const staff = { id: 'u-reader', external: false, grant: grant([Permission.WORKSITE_READ, Permission.PLAN_READ]) };

describe('a page of the feed', () => {
  it('asks one more than the page to know there is a next, and names the actors in one read', async () => {
    const { port, names, run } = handler([row('e3'), row('e2', { actorId: 'u-gone' }), row('e1', { actorId: null })]);
    const page = await run.execute(new GetWorksiteActivityQuery(SITE, staff, undefined, '2'));
    expect(port.page).toHaveBeenCalledWith(SITE, { kinds: null, before: null, take: 3 });
    expect(names.names).toHaveBeenCalledTimes(1);
    expect(page.items.map((item) => item.actor)).toEqual([{ id: 'u-staff', label: 'Hedi u-staff' }, null]);
    expect(page.nextCursor).toBe(encodeActivityCursor({ occurredAt: new Date('2026-12-05T08:00:00.000Z'), id: 'e2' }));
    expect(page.trackedSince).toBe('2026-12-10');
  });

  it('takes the default page, and links a source only with the right to open it', async () => {
    const { port, run } = handler([row('e1'), row('e2', { kind: 'expense.recorded', params: { type: 'fuel' } }), row('e3', { kind: 'weather.changed' })]);
    const page = await run.execute(new GetWorksiteActivityQuery(SITE, staff, undefined, undefined));
    expect(port.page).toHaveBeenCalledWith(SITE, expect.objectContaining({ take: ACTIVITY_PAGE.defaultLimit + 1 }));
    // A kind this API no longer knows is left out, never sent half.
    expect(page.items.map((item) => [item.id, item.subjectId])).toEqual([['e1', 's1'], ['e2', null]]);
    expect(page.nextCursor).toBeNull();
  });

  it('asks an outside reader’s kinds of the query, and rebuilds each for them', async () => {
    const { port, run } = handler([row('e1'), row('e2', { kind: 'measurement.refused', params: { number: 3 }, actorId: 'u-eng' })]);
    const page = await run.execute(new GetWorksiteActivityQuery(SITE, { id: 'u-eng', external: true, grant: grant([Permission.WORKSITE_READ, Permission.PLAN_READ]) }, undefined, undefined));
    expect(port.page).toHaveBeenCalledWith(SITE, expect.objectContaining({ kinds: ACTIVITY_OUTSIDE_KINDS }));
    expect(page.items.map((item) => [item.actor?.id ?? null, item.subjectId])).toEqual([[null, null], ['u-eng', null]]);
  });

  it('names a worker as now, by id, in one read — never from the event; one gone names nobody', async () => {
    const corrected = { kind: 'timesheet.corrected', params: { date: '2026-12-05' } };
    const { port, run } = handler([
      row('e1', { ...corrected, subjectId: 'w-1', subjectLabel: 'Ancien nom' }),
      row('e2', { ...corrected, subjectId: 'w-gone' }),
      row('e3', { kind: 'consumption.recorded', params: { quantity: 1, unit: 't' }, subjectId: 'm-1', subjectLabel: 'Grave' }),
    ]);
    const timekeeper = { ...staff, grant: grant([Permission.WORKSITE_READ, Permission.TIMESHEET_READ]) };
    const page = await run.execute(new GetWorksiteActivityQuery(SITE, timekeeper, undefined, undefined));
    expect(port.workerNames).toHaveBeenCalledTimes(1);
    expect(port.workerNames).toHaveBeenCalledWith(['w-1', 'w-gone']);
    expect(page.items.map((item) => item.subjectLabel)).toEqual(['Ouvrier w-1', null, 'Grave']);
  });

  it('names no worker to whoever does not read the timesheet there — and reads none for them', async () => {
    const corrected = { kind: 'timesheet.corrected', params: { date: '2026-12-05' }, subjectId: 'w-1' };
    const elsewhere = { ...staff, grant: { accesses: [{ permissions: [Permission.TIMESHEET_READ], allWorksites: false, worksiteIds: ['other-site'] }, ...grant([Permission.WORKSITE_READ]).accesses] } as IAccessGrant };
    for (const reader of [staff, elsewhere]) {
      const { port, run } = handler([row('e1', corrected)]);
      const page = await run.execute(new GetWorksiteActivityQuery(SITE, reader, undefined, undefined));
      expect(page.items.map((item) => [item.kind, item.subjectLabel, item.subjectId])).toEqual([['timesheet.corrected', null, null]]);
      expect(port.workerNames).toHaveBeenCalledWith([]);
    }
  });

  it.each(['0', '51', '1.5', 'x', '020'])('refuses limit %j', async (limit) => {
    await expect(handler([]).run.execute(new GetWorksiteActivityQuery(SITE, staff, undefined, limit))).rejects.toBeInstanceOf(InvalidActivityLimitException);
  });

  it('refuses a cursor it did not make, and reads on from one it did', async () => {
    const { port, run } = handler([]);
    await expect(run.execute(new GetWorksiteActivityQuery(SITE, staff, 'nope!', undefined))).rejects.toBeInstanceOf(InvalidActivityCursorException);
    const before = { occurredAt: new Date('2026-12-05T08:00:00.000Z'), id: '0b6f3c1e-2d4a-4c5b-9e8f-7a6b5c4d3e2f' };
    await run.execute(new GetWorksiteActivityQuery(SITE, staff, encodeActivityCursor(before), undefined));
    expect(port.page).toHaveBeenCalledWith(SITE, expect.objectContaining({ before }));
  });
});
