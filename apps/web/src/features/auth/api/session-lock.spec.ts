import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_CALL_TIMEOUT_MS } from '@/shared/api/session-call';
import { underSessionLock } from './session-lock';

/** A Web Locks stand-in: one holder at a time per name, the others queued in order. */
function fakeLocks() {
  const queues = new Map<string, Promise<unknown>>();
  const names: string[] = [];
  return {
    names,
    request: vi.fn((name: string, _options: unknown, work: () => Promise<unknown>) => {
      names.push(name);
      const previous = queues.get(name) ?? Promise.resolve();
      const run = previous.then(() => work(), () => work());
      queues.set(name, run.catch(() => undefined));
      return run;
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('underSessionLock', () => {
  it('runs two renewals one after the other — never both at once', async () => {
    const locks = fakeLocks();
    vi.stubGlobal('navigator', { locks });
    let running = 0;
    let most = 0;
    const renewal = async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return 'ok';
    };

    await Promise.all([underSessionLock(renewal), underSessionLock(renewal)]);

    expect(most).toBe(1);
    expect(locks.names).toEqual(['chantia:session-refresh-token', 'chantia:session-refresh-token']);
  });

  it('gives the work’s answer and its failure back as they are', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    await expect(underSessionLock(async () => 42)).resolves.toBe(42);
    await expect(underSessionLock(async () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    // A failure does not keep the lock.
    await expect(underSessionLock(async () => 'after')).resolves.toBe('after');
  });

  it('runs the work as it is where the browser has no Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    await expect(underSessionLock(async () => 'plain')).resolves.toBe('plain');
  });

  it('abandons a call that never answers after its limit — and the next tab gets the lock', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    // The fallback path, so that fake timers drive the deadline.
    vi.stubGlobal('AbortSignal', { timeout: undefined });
    vi.useFakeTimers();
    const hung = underSessionLock(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const next = underSessionLock(async () => 'renewed');
    const settled = hung.catch((error: Error) => error.message);

    await vi.advanceTimersByTimeAsync(SESSION_CALL_TIMEOUT_MS - 1);
    let done = false;
    void next.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await settled).toBe('aborted');
    await expect(next).resolves.toBe('renewed');
  });

  it('counts that limit from when the lock is held, with the platform’s own timeout where there is one', async () => {
    vi.stubGlobal('navigator', {});
    const timeout = vi.fn(() => new AbortController().signal);
    vi.stubGlobal('AbortSignal', { timeout });
    await underSessionLock(async (signal) => signal);
    expect(timeout).toHaveBeenCalledWith(SESSION_CALL_TIMEOUT_MS);
    // Longer than the API takes to wake up.
    expect(SESSION_CALL_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
  });
});
