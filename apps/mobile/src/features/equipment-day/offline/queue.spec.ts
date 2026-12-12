import AsyncStorage from '@react-native-async-storage/async-storage';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, EQUIPMENT_LOG_ERRORS } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { fetchDay } from '../api';
import { bodyOf, isQueuedLog, nextDue, outcomeOf, splitByAge, supersedes, type QueuedLog } from './queue';
import { isKeptMachine, keepDay, keepQueue, readDay, readQueue } from './storage';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 10, 12);
const entry = (more: Partial<QueuedLog> = {}): QueuedLog => ({
  key: '00000000-0000-4000-8000-000000000001',
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  equipmentId: 'niv-1',
  designation: 'Niveleuse',
  date: '2026-12-10',
  meterReading: 4512,
  runningHours: 7,
  breakdownHours: 1,
  tankLiters: 100,
  stationLiters: 20,
  note: null,
  queuedAt: now,
  attempts: 0,
  nextTryAt: now,
  ...more,
});
const error = (status: number, code?: string) => new ApiError(status, 'x', code ? [{ field: 'x', code, message: 'x' }] : undefined);

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('a queued log (docs/30 §6)', () => {
  it('is sent as the contract’s body, its key as clientId — nothing of the queue’s own', () => {
    expect(bodyOf(entry({ fleetNumber: 'NIV-2' }))).toEqual({
      clientId: '00000000-0000-4000-8000-000000000001',
      worksiteId: '00000000-0000-4000-8000-0000000007a7',
      equipmentId: 'niv-1',
      date: '2026-12-10',
      meterReading: 4512,
      runningHours: 7,
      breakdownHours: 1,
      tankLiters: 100,
  stationLiters: 20,
      note: null,
    });
  });

  it('is read back only as this app writes it: a field more, or one missing, and it is never sent', () => {
    expect(isQueuedLog(entry())).toBe(true);
    expect(isQueuedLog(entry({ refused: 'alreadyLogged' }))).toBe(true);
    expect(isQueuedLog({ ...entry(), dailyRate: 120_000 })).toBe(false);
    expect(isQueuedLog(entry({ fleetNumber: 'NIV-2' }))).toBe(true);
    expect(isQueuedLog(entry({ fleetNumber: null }))).toBe(true);
    for (const wrong of [7, '', ['NIV-2'], 'N'.repeat(201)]) {
      expect(isQueuedLog(entry({ fleetNumber: wrong as never }))).toBe(false);
    }
    const { note: _note, ...missing } = entry();
    expect(isQueuedLog(missing)).toBe(false);
    expect(isQueuedLog(entry({ refused: 'whatever' as never }))).toBe(false);
    expect(isQueuedLog(entry({ date: '10/12/2026' }))).toBe(false);
    // One fuel without its source, as before docs/30 §11.2: never sent — the API takes the two sources only.
    const { tankLiters: _tank, stationLiters: _station, ...sourceless } = entry();
    expect(isQueuedLog({ ...sourceless, fuelLiters: 120 })).toBe(false);
    expect(isQueuedLog(entry({ tankLiters: -1 }))).toBe(false);
    expect(isQueuedLog(entry({ stationLiters: '20' as never }))).toBe(false);
  });

  it('older than seven days, is given up — and counted, so the person is told', async () => {
    await keepQueue('u1', [entry({ key: 'old-1', queuedAt: now - 8 * DAY }), entry({ key: 'fresh' })], now);
    const read = await readQueue('u1', now);
    expect(read.queue.map((one) => one.key)).toEqual(['fresh']);
    expect(read.dropped).toBe(1);
    expect(splitByAge([entry({ queuedAt: now - 8 * DAY })], now).dropped).toHaveLength(1);
  });

  it('leaves in order, never a refused one, nor one waiting its turn', () => {
    const refused = entry({ key: 'a', refused: 'notAssigned' });
    // Tried once already, its next try still to come.
    const later = entry({ key: 'b', attempts: 1, nextTryAt: now + 60_000 });
    const due = entry({ key: 'c' });
    expect(nextDue([refused, later, due], now)?.key).toBe('c');
  });

  it('a second log of the same machine and day supersedes the waiting one — not a refused one, nor another day', () => {
    const next = { equipmentId: 'niv-1', date: '2026-12-10' };
    expect(supersedes(next)(entry())).toBe(true);
    expect(supersedes(next)(entry({ refused: 'alreadyLogged' }))).toBe(false);
    expect(supersedes(next)(entry({ date: '2026-12-09' }))).toBe(false);
    expect(supersedes(next)(entry({ equipmentId: 'cyl-1' }))).toBe(false);
  });
});

describe('a failed send', () => {
  it('no answer, a server error, a limit: sent again later, under the same key', () => {
    expect(outcomeOf(new Error('network'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(error(503))).toEqual({ kind: 'retry' });
    expect(outcomeOf(error(429))).toEqual({ kind: 'retry' });
    expect(outcomeOf(error(408))).toEqual({ kind: 'retry' });
  });

  it('401: kept for the same account', () => {
    expect(outcomeOf(error(401))).toEqual({ kind: 'session' });
  });

  it('a refusal: kept with its code, never sent again — by its code, else by its status', () => {
    expect(outcomeOf(error(409, EQUIPMENT_LOG_ERRORS.alreadyLogged))).toEqual({ kind: 'refused', reason: 'alreadyLogged' });
    expect(outcomeOf(error(400, EQUIPMENT_LOG_ERRORS.meterBackwards))).toEqual({ kind: 'refused', reason: 'meterBackwards' });
    expect(outcomeOf(error(409, EQUIPMENT_LOG_ERRORS.clientIdTaken))).toEqual({ kind: 'refused', reason: 'clientIdTaken' });
    expect(outcomeOf(error(404))).toEqual({ kind: 'refused', reason: 'notYours' });
    expect(outcomeOf(error(403))).toEqual({ kind: 'refused', reason: 'notYours' });
    expect(outcomeOf(error(400))).toEqual({ kind: 'refused', reason: 'invalid' });
  });
});

describe('the day’s machines, as kept', () => {
  const machine = { equipmentId: 'niv-1', designation: 'Niveleuse', fleetNumber: 'N12', previousMeter: { reading: 4505.5, on: '2026-12-09' }, nextMeter: null, log: null };

  it('are taken field by field from the API: a price, who logged, go no further', async () => {
    const api = new MockAdapter(apiClient);
    api.onGet(/\/worksites\/00000000-0000-4000-8000-0000000007a7\/equipment-day/).reply(200, {
      date: '2026-12-10',
      machines: [
        { ...machine, dailyRate: 120_000, previousMeter: { reading: 4505.5, on: '2026-12-09', worksite: 'RN7' } },
        {
          ...machine,
          equipmentId: 'cyl-1',
          log: { id: 'l1', worksiteId: '00000000-0000-4000-8000-0000000007a7', equipmentId: 'cyl-1', date: '2026-12-10', meterReading: null, runningHours: 6, breakdownHours: 0, tankLiters: null, stationLiters: null, note: null, byLabel: 'Amel B.', clockAdjusted: false, updatedAt: 'u' },
        },
      ],
    });
    const read = await fetchDay('00000000-0000-4000-8000-0000000007a7', '2026-12-10');
    api.restore();
    expect(read.every(isKeptMachine)).toBe(true);
    expect(JSON.stringify(read)).not.toMatch(/(?<!\d)(?:120000)(?!\d)|dailyRate|byLabel|Amel|RN7|clockAdjusted/);
  });

  it('are read back exactly: a price slipped in, the whole day is refused', async () => {
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-10', [machine]);
    expect((await readDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-10'))?.value).toEqual([machine]);
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-10', [machine, { ...machine, dailyRate: 120_000 } as never]);
    expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-10')).toBeNull();
    expect(isKeptMachine({ ...machine, previousMeter: { reading: 1, on: 'x', worksite: 'RN7' } })).toBe(false);
  });
});
