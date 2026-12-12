import { describe, expect, it, vi } from 'vitest';
import { firstFactDays } from './actual-dates';

type Sources = Parameters<typeof firstFactDays>[0];

/** Each source answering these rows, grouped already, on worksite `ws` unless said: what it is asked is the integration tests' affair. */
function sources(rows: { worked?: object[]; measured?: object[]; checked?: object[]; marked?: object[] } = {}) {
  const groupBy = (answer: object[] = []) => ({ groupBy: vi.fn(async () => answer.map((row) => ({ worksiteId: 'ws', ...row }))) });
  return { timesheet: groupBy(rows.worked), quantityEntry: groupBy(rows.measured), controlCheck: groupBy(rows.checked), taskCompletion: groupBy(rows.marked) };
}
const read = (db: ReturnType<typeof sources>, shares: [string, string][] = [], work?: { steps: number }) =>
  firstFactDays(db as unknown as Sources, ['ws'], new Map([['t', 'ws'], ...shares.map(([, task]) => [task, 'ws'] as const)]), new Map(shares), work);

describe('the first day of a fact on each line (docs/33 §3.3)', () => {
  it('reads each source once, whatever the number of lines', async () => {
    for (const lines of [0, 1, 500]) {
      const ids = Array.from({ length: lines }, (_, index) => `t${index}`);
      const at = new Date('2026-12-01T08:00:00Z');
      const db = sources({
        worked: ids.map((taskId) => ({ taskId, _min: { date: new Date('2026-12-02T00:00:00Z') } })),
        measured: ids.map((id) => ({ taskContractItemId: `s-${id}`, _min: { doneOn: new Date('2026-12-03T00:00:00Z') } })),
        checked: ids.map((taskId) => ({ taskId, _min: { checkedAt: at } })),
        marked: ids.map((taskId) => ({ taskId, _min: { at } })),
      });
      const work = { steps: 0 };
      expect((await read(db, ids.map((id) => [`s-${id}`, id]), work)).size).toBe(lines);
      expect(work.steps).toBe(4);
      expect(Object.values(db).map((source) => source.groupBy.mock.calls.length)).toEqual([1, 1, 1, 1]);
    }
  });

  it('bounds every read to the worksites asked: never the company’s whole history', async () => {
    const db = sources();
    await read(db);
    for (const source of Object.values(db)) {
      expect(source.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ worksiteId: { in: ['ws'] } }) }));
    }
  });

  it('keeps the earliest of the four, whichever it is', async () => {
    const days = { worked: '2026-12-05', measured: '2026-12-05', checked: '2026-12-05', marked: '2026-12-05' };
    for (const first of Object.keys(days) as (keyof typeof days)[]) {
      const on = { ...days, [first]: '2026-12-01' };
      const db = sources({
        worked: [{ taskId: 't', _min: { date: new Date(`${on.worked}T00:00:00Z`) } }],
        measured: [{ taskContractItemId: 's', _min: { doneOn: new Date(`${on.measured}T00:00:00Z`) } }],
        checked: [{ taskId: 't', _min: { checkedAt: new Date(`${on.checked}T10:00:00Z`) } }],
        marked: [{ taskId: 't', _min: { at: new Date(`${on.marked}T10:00:00Z`) } }],
      });
      expect([first, (await read(db, [['s', 't']])).get('t')]).toEqual([first, '2026-12-01']);
    }
  });

  it('a line of two shares starts with the first of them', async () => {
    const entry = (taskContractItemId: string, day: string) => ({ taskContractItemId, _min: { doneOn: new Date(`${day}T00:00:00Z`) } });
    const db = sources({ measured: [entry('s1', '2026-12-04'), entry('s2', '2026-12-02')] });
    expect([...(await read(db, [['s1', 't'], ['s2', 't']]))]).toEqual([['t', '2026-12-02']]);
  });

  it('brings an instant to the site’s day: 23:30 UTC is the next day in Tunis — a plain day stays itself', async () => {
    const late = new Date('2026-12-01T23:30:00Z');
    expect((await read(sources({ checked: [{ taskId: 't', _min: { checkedAt: late } }] }))).get('t')).toBe('2026-12-02');
    expect((await read(sources({ marked: [{ taskId: 't', _min: { at: late } }] }))).get('t')).toBe('2026-12-02');
    expect((await read(sources({ worked: [{ taskId: 't', _min: { date: new Date('2026-12-01T00:00:00Z') } }] }))).get('t')).toBe('2026-12-01');
  });
});
