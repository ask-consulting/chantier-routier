import { afterEach, describe, expect, it, vi } from 'vitest';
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
});
