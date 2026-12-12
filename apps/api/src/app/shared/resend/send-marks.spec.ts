import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEND_ERRORS } from '@chantia/shared';
import { Arrival, SendLimits, SendMarks, SendOutcome } from './send-marks';

const LIMITS: SendLimits = { keptMs: 1_000, waitMs: 100, perAccount: 2, total: 3 };

describe('SendMarks', () => {
  let marks: SendMarks;
  beforeEach(() => {
    vi.useFakeTimers();
    marks = new SendMarks(LIMITS);
  });
  afterEach(() => {
    marks.onModuleDestroy();
    vi.useRealTimers();
  });

  /** Arrives, runs, ends so. */
  const sent = async (outcome: SendOutcome, account = 'a', id = '1', content = 'x') => {
    const arrival = await marks.arrive(account, id, content);
    settle(arrival, outcome);
  };
  const settle = (arrival: Arrival, outcome: SendOutcome) => {
    if (!arrival.run) {
      throw new Error(`Not run: ${arrival.code}`);
    }
    arrival.settle(outcome);
  };
  const code = async (account = 'a', id = '1', content = 'x') => {
    const arrival = await marks.arrive(account, id, content);
    return arrival.run ? 'run' : arrival.code;
  };

  it('answers a later arrival by how the first ended', async () => {
    await sent('recorded');
    expect(await code()).toBe(SEND_ERRORS.alreadyRecorded);
    await sent('unknown', 'a', '2');
    expect(await code('a', '2')).toBe(SEND_ERRORS.maybeRecorded);
    await sent('refused', 'b');
    expect(await code('b')).toBe('run');
  });

  it('tells another content apart, whether the first ended or not', async () => {
    await marks.arrive('a', '1', 'x');
    expect(await code('a', '1', 'y')).toBe(SEND_ERRORS.keyReused);
    await sent('recorded', 'a', '2');
    expect(await code('a', '2', 'y')).toBe(SEND_ERRORS.keyReused);
  });

  it('waits for the first to end, not for ever', async () => {
    const first = await marks.arrive('a', '1', 'x');
    const [quick, slow] = [code(), code()];
    await vi.advanceTimersByTimeAsync(LIMITS.waitMs - 1);
    settle(first, 'recorded');
    expect([await quick, await slow]).toEqual([SEND_ERRORS.alreadyRecorded, SEND_ERRORS.alreadyRecorded]);
    await marks.arrive('b', '1', 'x');
    const late = code('b');
    await vi.advanceTimersByTimeAsync(LIMITS.waitMs);
    expect(await late).toBe(SEND_ERRORS.maybeRecorded);
  });

  it('refused, lets those who waited through one at a time', async () => {
    const first = await marks.arrive('a', '1', 'x');
    const arrived: Arrival[] = [];
    const waiting = [1, 2, 3].map(() => marks.arrive('a', '1', 'x').then((arrival) => void arrived.push(arrival)));
    settle(first, 'refused');
    await vi.advanceTimersByTimeAsync(1);
    expect(arrived.map(({ run }) => run)).toEqual([true]);
    settle(arrived[0]!, 'recorded');
    await Promise.all(waiting);
    expect(arrived.map((arrival) => (arrival.run ? 'run' : arrival.code))).toEqual(['run', SEND_ERRORS.alreadyRecorded, SEND_ERRORS.alreadyRecorded]);
  });

  it('forgets a mark once kept long enough — on reading, and by sweeping; never one still running', async () => {
    await sent('recorded');
    const running = await marks.arrive('b', '1', 'x');
    vi.setSystemTime(Date.now() + LIMITS.keptMs - 1);
    expect(await code()).toBe(SEND_ERRORS.alreadyRecorded);
    vi.setSystemTime(Date.now() + 1);
    expect(await code()).toBe('run');
    await vi.advanceTimersByTimeAsync(LIMITS.keptMs * 2);
    // Both still run: the one just read again, and the other.
    expect(marks.size).toBe(2);
    settle(running, 'recorded');
    await vi.advanceTimersByTimeAsync(LIMITS.keptMs * 2);
    expect(marks.size).toBe(1);
  });

  it('full, runs without a mark — an account’s share takes nothing from another’s', async () => {
    await sent('recorded', 'a', '1');
    await sent('recorded', 'a', '2');
    expect([await code('a', '3'), await code('a', '3')]).toEqual(['run', 'run']);
    await sent('recorded', 'b', '1');
    expect(await code('b', '1')).toBe(SEND_ERRORS.alreadyRecorded);
    // All of the room taken: the next account runs unmarked too.
    expect([await code('c', '1'), await code('c', '1')]).toEqual(['run', 'run']);
    // Room again once the marks are gone.
    await vi.advanceTimersByTimeAsync(LIMITS.keptMs * 2);
    expect(marks.size).toBe(0);
    await sent('recorded', 'a', '4');
    expect(await code('a', '4')).toBe(SEND_ERRORS.alreadyRecorded);
  });
});
