import { describe, expect, it } from 'vitest';
import { MaterialUnit, type IMaterialConsumption, type IWorksiteTask } from '@chantia/shared';
import { addDays, lastWeek, lowestTasks, periodRefusal, totals } from './consumptions';

const line = (over: Partial<IMaterialConsumption>): IMaterialConsumption => ({
  id: 'c-1',
  clientId: 'k-1',
  taskId: 't-1',
  materialId: 'm-sand',
  labels: { fr: 'Sable', ar: 'رمل' },
  label: null,
  unit: MaterialUnit.CUBIC_METRE,
  quantity: 1,
  usedOn: '2026-12-07',
  recordedByLabel: 'Hedi J.',
  recordedAt: '2026-12-07T08:00:00Z',
  cancelledAt: null,
  cancelledByLabel: null,
  replacedById: null,
  ...over,
});

describe('the consumptions read on the web (docs/25)', () => {
  it('opens on the last week, today counted, across a month', () => {
    expect(lastWeek('2026-12-03')).toEqual({ from: '2026-11-27', to: '2026-12-03' });
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('asks the API only for a period it reads: in order, not to come, 31 days at most', () => {
    expect(periodRefusal('2026-12-01', '2026-12-31', '2026-12-31')).toBeNull();
    expect(periodRefusal('2026-11-30', '2026-12-31', '2026-12-31')).toBe('tooLong');
    expect(periodRefusal('2026-12-05', '2026-12-04', '2026-12-31')).toBe('order');
    expect(periodRefusal('2026-12-01', '2026-12-08', '2026-12-07')).toBe('future');
  });

  it('offers the lowest lines only, each named with those above it', () => {
    const tasks = [
      { id: 'p', label: 'Terrassement', children: [{ id: 't', label: 'Déblai', children: [{ id: 's', label: 'Décapage', children: [] }] }, { id: 'u', label: 'Remblai', children: [] }] },
    ] as unknown as IWorksiteTask[];
    expect(lowestTasks(tasks)).toEqual([
      { id: 's', label: 'Terrassement › Déblai › Décapage' },
      { id: 'u', label: 'Terrassement › Remblai' },
    ]);
  });

  it('sums by material in its unit, without the lines cancelled or replaced — and 0.1 + 0.2 is 0.3', () => {
    const summed = totals(
      [
        line({ id: 'a', quantity: 0.1 }),
        line({ id: 'b', quantity: 0.2 }),
        line({ id: 'c', quantity: 5, cancelledAt: '2026-12-07T09:00:00Z', replacedById: 'a' }),
        line({ id: 'd', materialId: 'own-1', label: 'Gravette 4/6', labels: {}, unit: MaterialUnit.TONNE, quantity: 2 }),
      ],
      'fr',
    );
    expect(summed).toEqual([
      { materialId: 'own-1', name: 'Gravette 4/6', unit: MaterialUnit.TONNE, quantity: 2 },
      { materialId: 'm-sand', name: 'Sable', unit: MaterialUnit.CUBIC_METRE, quantity: 0.3 },
    ]);
  });
});
