import { act, renderHook, waitFor } from '@testing-library/react-native';
import { goOnline } from '@/test/network';
import { resumeWrites, stopWrites } from './outbox';
import { tryLater, useWriteQueue, type QueuedWrite, type WriteQueueSpec } from './use-write-queue';

/**
 * Taking up again where the app stopped (the tech lead's list): the app killed
 * in the middle of a send, a 401 while the queue empties, a 409 for a key
 * already used. Whatever happens: no write lost, none sent twice at once, and
 * none sent again once the API said no.
 */
interface Item extends QueuedWrite {
  refused?: string;
}
const item = (key: string): Item => ({ key, attempts: 0, nextTryAt: 0 });

class Refusal extends Error {}
class SessionGone extends Error {}

/** The phone's storage: it outlives the app. */
function phone(initial: Item[]) {
  return { kept: initial.map((one) => ({ ...one })) };
}

/** A queue kept on that storage, whose sends answer only when the test says so. */
function queueOn(storage: { kept: Item[] }) {
  const sends: { key: string; settle(outcome: 'sent' | Error): void }[] = [];
  let inFlight = 0;
  let mostAtOnce = 0;
  const spec: WriteQueueSpec<Item> = {
    source: 'resume',
    read: async () => ({ queue: storage.kept.map((one) => ({ ...one })), dropped: 0 }),
    keep: async (_owner, queue) => {
      storage.kept = queue.map((one) => ({ ...one }));
      return 'kept' as const;
    },
    nextDue: (queue, now) => queue.find((one) => one.refused === undefined && (one.attempts === 0 || one.nextTryAt <= now)),
    waiting: (queue) => queue.filter((one) => one.refused === undefined),
    timed: (one) => one.refused === undefined && one.attempts > 0,
    send: (one) => {
      inFlight += 1;
      mostAtOnce = Math.max(mostAtOnce, inFlight);
      return new Promise((resolve, reject) => {
        sends.push({
          key: one.key,
          settle: (outcome) => {
            inFlight -= 1;
            if (outcome === 'sent') {
              resolve('sent');
            } else {
              reject(outcome);
            }
          },
        });
      });
    },
    failed: (_one, error) =>
      error instanceof SessionGone
        ? { kind: 'session' }
        : { kind: 'change', change: (one) => (error instanceof Refusal ? { ...one, refused: error.message } : tryLater(one)) },
  };
  return { spec, sends, mostAtOnce: () => mostAtOnce };
}

const keys = (sends: { key: string }[]) => sends.map((one) => one.key);

describe('the queue, taken up again', () => {
  beforeEach(() => {
    goOnline();
    resumeWrites();
  });

  it('the app killed in the middle of a send: started again, the same write goes again first, under the same key — nothing lost, the next after it', async () => {
    const storage = phone([item('a'), item('b')]);
    const first = queueOn(storage);
    const killed = await renderHook(() => useWriteQueue('u1', first.spec));
    await waitFor(() => expect(keys(first.sends)).toEqual(['a']));
    // Killed: no answer will come, nothing more runs.
    await killed.unmount();
    expect(storage.kept.map((one) => one.key)).toEqual(['a', 'b']);

    const second = queueOn(storage);
    const again = await renderHook(() => useWriteQueue('u1', second.spec));
    // The API may have it already: the same key lets it answer with what it kept.
    await waitFor(() => expect(keys(second.sends)).toEqual(['a']));
    await act(async () => second.sends[0]!.settle('sent'));
    await waitFor(() => expect(keys(second.sends)).toEqual(['a', 'b']));
    await act(async () => second.sends[1]!.settle('sent'));

    await waitFor(() => expect(storage.kept).toEqual([]));
    expect(keys(first.sends)).toEqual(['a']);
    await again.unmount();
  });

  it('a 401 while the queue empties: it stops there, keeps that write and those after it as they were, and goes on once the session is back — each once', async () => {
    const storage = phone([item('a'), item('b'), item('c')]);
    const queue = queueOn(storage);
    const view = await renderHook(() => useWriteQueue('u1', queue.spec));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a']));
    await act(async () => queue.sends[0]!.settle('sent'));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a', 'b']));

    await act(async () => queue.sends[1]!.settle(new SessionGone()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(keys(queue.sends)).toEqual(['a', 'b']);
    // Neither tried later nor refused: kept as they were.
    expect(storage.kept).toEqual([item('b'), item('c')]);

    // Signed in again: the queue is told to go on.
    await act(async () => {
      stopWrites();
      resumeWrites();
    });
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a', 'b', 'b']));
    await act(async () => queue.sends[2]!.settle('sent'));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a', 'b', 'b', 'c']));
    await act(async () => queue.sends[3]!.settle('sent'));
    await waitFor(() => expect(storage.kept).toEqual([]));
    await view.unmount();
  });

  it('the account left in the middle of a send: the send cancelled is neither a refusal nor a try — kept as it was, for that account', async () => {
    const storage = phone([item('a'), item('b')]);
    const queue = queueOn(storage);
    const view = await renderHook(() => useWriteQueue('u1', queue.spec));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a']));
    await act(async () => {
      stopWrites();
      // What the cancelled request answers.
      queue.sends[0]!.settle(new Refusal('canceled'));
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(storage.kept).toEqual([item('a'), item('b')]);
    expect(keys(queue.sends)).toEqual(['a']);
    await view.unmount();
  });

  it('a write added while another is on its way and then waits: the new one still goes, without another trigger', async () => {
    const storage = phone([item('a')]);
    const queue = queueOn(storage);
    const view = await renderHook(() => useWriteQueue('u1', queue.spec));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a']));
    await act(async () => {
      await view.result.current.add('u1', item('b'));
      queue.sends[0]!.settle(new Error('no answer'));
    });
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a', 'b']));
    await act(async () => queue.sends[1]!.settle('sent'));
    await waitFor(() => expect(storage.kept.map((one) => one.key)).toEqual(['a']));
    expect(storage.kept[0]!.attempts).toBe(1);
    await view.unmount();
  });

  it('a 409, the key already holding another write: said on its row, never sent again — not on the next try, not after a restart — and the next goes', async () => {
    const storage = phone([item('a'), item('b')]);
    const queue = queueOn(storage);
    const view = await renderHook(() => useWriteQueue('u1', queue.spec));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a']));
    await act(async () => queue.sends[0]!.settle(new Refusal('clientIdTaken')));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a', 'b']));
    await act(async () => queue.sends[1]!.settle('sent'));
    await waitFor(() => expect(storage.kept).toEqual([{ ...item('a'), refused: 'clientIdTaken' }]));

    await act(async () => view.result.current.flush());
    await view.unmount();
    const restarted = queueOn(storage);
    const again = await renderHook(() => useWriteQueue('u1', restarted.spec));
    await act(async () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(restarted.sends).toEqual([]);
    expect(storage.kept).toEqual([{ ...item('a'), refused: 'clientIdTaken' }]);
    await again.unmount();
  });

  it('every trigger at once while a write is on its way — flushes, writes resumed, a new write — and still one send at a time, each once', async () => {
    const storage = phone([item('a')]);
    const queue = queueOn(storage);
    const view = await renderHook(() => useWriteQueue('u1', queue.spec));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a']));

    await act(async () => {
      void view.result.current.flush();
      void view.result.current.flush();
      resumeWrites();
      await view.result.current.add('u1', item('b'));
    });
    expect(keys(queue.sends)).toEqual(['a']);
    await act(async () => queue.sends[0]!.settle('sent'));
    await waitFor(() => expect(keys(queue.sends)).toEqual(['a', 'b']));
    await act(async () => queue.sends[1]!.settle('sent'));
    await waitFor(() => expect(storage.kept).toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(keys(queue.sends)).toEqual(['a', 'b']);
    expect(queue.mostAtOnce()).toBe(1);
    await view.unmount();
  });
});
