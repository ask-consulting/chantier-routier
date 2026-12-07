import { act, renderHook, waitFor } from '@testing-library/react-native';
import { goOnline } from '@/test/network';
import { tryLater, useWriteQueue, type QueuedWrite, type WriteQueueSpec } from './use-write-queue';

interface Item extends QueuedWrite {
  refused?: string;
}

const item = (key: string): Item => ({ key, attempts: 0, nextTryAt: 0 });

/** A queue kept in memory, whose sends answer only when the test says so. */
function queueOf(kept: Item[]) {
  const answers: { key: string; settle(outcome: 'sent' | Error): void }[] = [];
  const spec: WriteQueueSpec<Item> = {
    source: 'test',
    read: async () => ({ queue: kept, dropped: 0 }),
    keep: async () => undefined,
    nextDue: (queue) => queue.find((one) => one.refused === undefined),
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

  it('tried later: nothing more until its wait is over', async () => {
    const { spec, answers } = queueOf([item('a'), item('b')]);
    const { unmount } = await renderHook(() => useWriteQueue('u1', spec));
    await waitFor(() => expect(answers).toHaveLength(1));

    await act(async () => answers[0]!.settle(new Error('no answer')));

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answers.map((one) => one.key)).toEqual(['a']);
    await unmount();
  });
});
