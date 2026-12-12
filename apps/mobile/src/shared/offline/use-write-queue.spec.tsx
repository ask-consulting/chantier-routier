import { act, renderHook, waitFor } from '@testing-library/react-native';
import { SessionChangedError } from '@/shared/api/http-client';
import { goOffline, goOnline } from '@/test/network';
import { resumeWrites, stopWrites } from './outbox';
import { pendingRows, usePendingRows, type PendingRow } from './pending-rows';
import { MAX_RETRY_DELAY_MS } from './retry';
import { tryLater, useWriteQueue, type QueuedWrite, type WriteQueueSpec } from './use-write-queue';

interface Item extends QueuedWrite {
  refused?: string;
  held?: boolean;
  queuedAt?: number;
}

const item = (key: string): Item => ({ key, attempts: 0, nextTryAt: 0 });

/** A queue kept in memory, whose sends answer only when the test says so. */
function queueOf(kept: Item[], source = 'test') {
  const answers: { key: string; settle(outcome: 'sent' | Error): void }[] = [];
  const spec: WriteQueueSpec<Item> = {
    source,
    read: async () => ({ queue: kept, dropped: 0 }),
    keep: async () => 'kept' as const,
    nextDue: (queue, now) => queue.find((one) => one.refused === undefined && !one.held && (one.attempts === 0 || one.nextTryAt <= now)),
    waiting: (queue) => queue.filter((one) => one.refused === undefined),
    timed: (one) => one.refused === undefined && one.attempts > 0,
    send: (one) =>
      new Promise((resolve, reject) => {
        answers.push({ key: one.key, settle: (outcome) => (outcome === 'sent' ? resolve('sent') : reject(outcome)) });
      }),
    failed: (_one, error) => ({
      kind: 'change',
      change: (one) => (error instanceof Error && error.message === 'refused' ? { ...one, refused: 'no' } : tryLater(one)),
    }),
    describe: (one) => ({
      queuedAt: one.queuedAt ?? 0,
      worksiteId: '00000000-0000-4000-8000-0000000007a7',
      what: 'test.what',
      detail: { key: 'test.detail', values: {} },
      ...(one.refused === undefined ? {} : { refusal: one.refused }),
      ...(one.held ? { photoLost: true } : {}),
    }),
  };
  return { spec, answers };
}

describe('useWriteQueue', () => {
  beforeEach(() => goOnline());

  it('given up while on its way and then refused: the next one still goes, without waiting for another trigger', async () => {
    const { spec, answers } = queueOf([item('a'), item('b')]);
    const { result, unmount } = await renderHook(() => useWriteQueue('u1', spec));
    await waitFor(() => expect(answers.map((one) => one.key)).toEqual(['a']));

    await act(async () => {
      await result.current.update('u1', 'a', () => null);
      answers[0]!.settle(new Error('refused'));
    });

    await waitFor(() => expect(answers.map((one) => one.key)).toEqual(['a', 'b']));
    await unmount();
  });

  it('its session over before it left: as it was, no try counted, and nothing more goes', async () => {
    const { spec, answers } = queueOf([item('a'), item('b')]);
    const { result, unmount } = await renderHook(() => useWriteQueue('u1', spec));
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => answers[0]!.settle(new SessionChangedError()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answers.map((one) => one.key)).toEqual(['a']);
    expect(result.current.current()).toEqual([item('a'), item('b')]);
    await unmount();
  });

  it('tried later: nothing more until its wait is over', async () => {
    const { spec, answers } = queueOf([item('a'), item('b')]);
    const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
    await waitFor(() => expect(answers).toHaveLength(1));

    await act(async () => answers[0]!.settle(new Error('no answer')));

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answers.map((one) => one.key)).toEqual(['a']);
    await unmount();
  });

  it('the clock set back an hour while the app is open: its next try is called for within the longest wait, not an hour on', async () => {
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    const spy = jest.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      delays.push(ms ?? 0);
      return real(handler, ms);
    }) as typeof setTimeout);
    try {
      // Tried once, its wait read an hour ahead of the phone.
      const { spec } = queueOf([{ ...item('a'), attempts: 1, nextTryAt: Date.now() + 3_600_000 }]);
      spec.nextDue = () => undefined;
      const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
      await waitFor(() => expect(delays.some((ms) => ms === MAX_RETRY_DELAY_MS)).toBe(true));
      expect(Math.max(...delays)).toBeLessThanOrEqual(MAX_RETRY_DELAY_MS);
      await unmount();
    } finally {
      spy.mockRestore();
    }
  });

  describe('« Envois en attente » (docs/23)', () => {
    const later = (key: string, queuedAt: number): Item => ({ key, attempts: 1, nextTryAt: Date.now() + 60_000, queuedAt });
    const rowsOf = (source: string) => pendingRows().filter((row) => row.source === source);

    it('says where each write stands, the oldest first: its next try online, waiting offline, refused, its photo lost', async () => {
      const { spec } = queueOf([later('b', 2), { ...item('a'), refused: 'expense.errors.notYours', queuedAt: 1 }, { ...item('c'), held: true, queuedAt: 3 }]);
      const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
      await waitFor(() => expect(rowsOf('test')).toHaveLength(3));
      expect(rowsOf('test').map((row) => [row.key, row.state.kind])).toEqual([
        ['a', 'refused'],
        ['b', 'later'],
        ['c', 'photoLost'],
      ]);
      expect(rowsOf('test')[0]!.state).toEqual({ kind: 'refused', reason: 'expense.errors.notYours' });

      // Offline, nothing leaves at its time: it waits for the network.
      await act(async () => goOffline());
      await waitFor(() => expect(rowsOf('test').find((row) => row.key === 'b')?.state).toEqual({ kind: 'waiting' }));
      await unmount();
    });

    it('« Réessayer maintenant » sends one waiting on its timer now, under its key, its tries kept — never a refused one, nor offline', async () => {
      const { spec, answers } = queueOf([later('b', 2), { ...item('a'), refused: 'no', queuedAt: 1 }]);
      const sent: Item[] = [];
      const send = spec.send;
      spec.send = (one, run) => {
        sent.push(one);
        return send(one, run);
      };
      const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
      await waitFor(() => expect(rowsOf('test')).toHaveLength(2));
      expect(rowsOf('test').find((row) => row.key === 'a')?.retryNow).toBeUndefined();

      await act(async () => goOffline());
      await waitFor(() => expect(rowsOf('test').find((row) => row.key === 'b')?.retryNow).toBeUndefined());
      await act(async () => goOnline());
      await waitFor(() => expect(rowsOf('test').find((row) => row.key === 'b')?.retryNow).toBeDefined());
      expect(answers).toHaveLength(0);

      await act(async () => rowsOf('test').find((row) => row.key === 'b')!.retryNow!());
      await waitFor(() => expect(answers.map((one) => one.key)).toEqual(['b']));
      expect(sent[0]).toMatchObject({ key: 'b', attempts: 1 });
      await unmount();
    });

    it('a second press starts no second send: nothing offered while its queue sends', async () => {
      const { spec, answers } = queueOf([later('b', 2), later('c', 3)]);
      const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
      await waitFor(() => expect(rowsOf('test').find((row) => row.key === 'b')?.retryNow).toBeDefined());
      const press = rowsOf('test').find((row) => row.key === 'b')!.retryNow!;

      await act(async () => press());
      await waitFor(() => expect(answers).toHaveLength(1));
      await waitFor(() => expect(rowsOf('test').every((row) => row.retryNow === undefined)).toBe(true));
      // Pressed again, from a row read before the send began: still one send under way.
      await act(async () => {
        press();
        rowsOf('test').find((row) => row.key === 'c')?.retryNow?.();
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(answers.map((one) => one.key)).toEqual(['b']);

      // Sent: its row leaves.
      await act(async () => answers[0]!.settle('sent'));
      await waitFor(() => expect(rowsOf('test').map((row) => row.key)).toEqual(['c']));
      await unmount();
    });

    it('shows only the account signed in: two queues, an account left — none of its rows stays', async () => {
      const one = queueOf([later('e1', 1)], 'expenses');
      const two = queueOf([later('j1', 2)], 'journal');
      const reads = (spec: WriteQueueSpec<Item>, mine: Item[]) => {
        spec.read = async (accountId) => ({ queue: accountId === 'u1' ? mine : [], dropped: 0 });
      };
      reads(one.spec, [later('e1', 1)]);
      reads(two.spec, [later('j1', 2)]);
      const first = await renderHook(({ account }: { account: string }) => useWriteQueue(account, one.spec), { initialProps: { account: 'u1' } });
      const second = await renderHook(({ account }: { account: string }) => useWriteQueue(account, two.spec), { initialProps: { account: 'u1' } });
      await waitFor(() => expect(pendingRows().map((row) => row.key)).toEqual(['e1', 'j1']));
      // Every value the screen would render from here on.
      const seen: (readonly PendingRow[])[] = [];
      const screenRows = await renderHook(() => {
        const rows = usePendingRows();
        seen.push(rows);
        return rows;
      });
      seen.length = 0;

      await first.rerender({ account: 'u2' });
      // Its queue switched: none of its rows, not even for one render — the journal's go with its own switch.
      expect(seen.flat().filter((row) => row.source === 'expenses')).toEqual([]);
      await second.rerender({ account: 'u2' });
      await waitFor(() => expect(pendingRows()).toEqual([]));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(pendingRows()).toEqual([]);
      await screenRows.unmount();
      await first.unmount();
      await second.unmount();
    });

    it('empties them all once the writes stop: leaving the account', async () => {
      const { spec } = queueOf([later('b', 2)]);
      const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
      await waitFor(() => expect(rowsOf('test')).toHaveLength(1));
      await act(async () => stopWrites());
      expect(pendingRows()).toEqual([]);
      resumeWrites();
      await unmount();
    });
  });
});
