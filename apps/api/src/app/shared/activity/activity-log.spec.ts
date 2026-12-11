import { describe, expect, it, vi } from 'vitest';
import { ActivityLog } from './activity-log';

describe('ActivityLog.record', () => {
  const tx = () => ({ activityEvent: { create: vi.fn(async () => ({})) } });
  const base = { worksiteId: 'w1', occurredAt: new Date('2026-12-05T08:00:00Z'), actorId: 'u1', task: { id: 't1', label: 'Bordures' }, subject: null };

  it('writes an event as the contract lists it, in the transaction given', async () => {
    const given = tx();
    await ActivityLog.record(given as never, 'org-1', { ...base, kind: 'consumption.recorded', params: { quantity: 12.5, unit: 't' }, subject: { id: 'm1', label: 'Grave' } });
    expect(given.activityEvent.create).toHaveBeenCalledWith({
      data: { organizationId: 'org-1', worksiteId: 'w1', kind: 'consumption.recorded', occurredAt: base.occurredAt, actorId: 'u1', taskId: 't1', taskLabel: 'Bordures', subjectId: 'm1', subjectLabel: 'Grave', params: { quantity: 12.5, unit: 't' } },
    });
  });

  it.each([
    ['a key not listed', { ...base, kind: 'task.done', params: { why: 'x' } }, /why/],
    ['a word of money', { ...base, kind: 'journal.noted', params: { date: '2026-12-05', price: 1 } }, /price/],
    ['a name where the kind has none', { ...base, kind: 'task.done', params: {}, subject: { id: 's', label: 'Hedi' } }, /subject.label/],
    ['a worker\'s name, which could never be erased', { ...base, kind: 'timesheet.corrected', params: { date: '2026-12-05' }, subject: { id: 'w', label: 'Hedi' } }, /subject.label/],
  ])('throws on %s, and writes nothing', async (_case, event, message) => {
    const given = tx();
    await expect(ActivityLog.record(given as never, 'org-1', event as never)).rejects.toThrow(message);
    expect(given.activityEvent.create).not.toHaveBeenCalled();
  });
});
