import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { fillPhone } from '@/test/phone-full';
import { forgetAccount, keep, read, reopen } from './device-store';
import { NotKeptBanner } from './not-kept-banner';
import { resumeWrites } from './outbox';
import { useWriteQueue, type QueuedWrite, type WriteQueue } from './use-write-queue';

const item = (key: string): QueuedWrite => ({ key, attempts: 0, nextTryAt: 0 });
const BANNER = /^Le téléphone n’a pas pu garder vos dernières saisies/;

let queue: WriteQueue<QueuedWrite>;
/** A queue on the phone's real storage, under a name every release knows. */
function Queue({ accountId }: { accountId: string | null }) {
  const mounted = useWriteQueue<QueuedWrite>(accountId, {
    source: 'journal',
    read: async (owner) => ({ queue: (await read<QueuedWrite[]>(owner, 'journal.queue'))?.value ?? [], dropped: 0 }),
    keep: (owner, items) => keep(owner, 'journal.queue', items),
    nextDue: (items) => items[0],
    waiting: (items) => items,
    timed: () => false,
    send: async () => 'sent',
    failed: () => ({ kind: 'session' }),
  });
  useEffect(() => {
    queue = mounted;
  });
  return null;
}
const app = (accountId: string | null) => (
  <I18nProvider accountLocale="fr" known>
    <NotKeptBanner />
    <Queue accountId={accountId} />
  </I18nProvider>
);
const onPhone = async () => (await read<QueuedWrite[]>('u1', 'journal.queue'))?.value.map((one) => one.key) ?? [];

let free: () => void = () => undefined;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  reopen('u1');
  resumeWrites();
  goOffline();
});
afterEach(() => {
  free();
  goOnline();
});

describe('an entry the phone could not keep', () => {
  it('is said; written again at the next change of the queue, the first entry with it, and no longer said', async () => {
    const view = await render(app('u1'));
    await act(async () => queue.add('u1', item('a')));
    expect(screen.queryByText(BANNER)).toBeNull();

    free = fillPhone();
    await act(async () => queue.add('u1', item('b')));
    expect(screen.getByText(BANNER)).toBeTruthy();
    expect(await onPhone()).toEqual(['a']);

    free();
    await act(async () => queue.add('u1', item('c')));
    expect(screen.queryByText(BANNER)).toBeNull();
    expect(await onPhone()).toEqual(['a', 'b', 'c']);
    await view.unmount();
  });

  it('is no longer said once all is sent, the phone still full', async () => {
    const view = await render(app('u1'));
    free = fillPhone();
    await act(async () => queue.add('u1', item('a')));
    expect(screen.getByText(BANNER)).toBeTruthy();
    await act(async () => goOnline());
    await waitFor(() => expect(queue.items).toEqual([]));
    expect(screen.queryByText(BANNER)).toBeNull();
    await view.unmount();
  });

  it('all sent, the phone still full: the entries kept before go too — nothing read again at the next start', async () => {
    const view = await render(app('u1'));
    await act(async () => queue.add('u1', item('a')));
    expect(await onPhone()).toEqual(['a']);
    free = fillPhone();
    await act(async () => goOnline());
    await waitFor(() => expect(queue.items).toEqual([]));
    await waitFor(async () => expect(await AsyncStorage.getAllKeys()).toEqual([]));
    await view.unmount();
  });

  it('two writes at once: the last one asked is said, whichever is answered last', async () => {
    const view = await render(app('u1'));
    const setItem = AsyncStorage.setItem;
    const answers: { keep(): void; refuse(): void }[] = [];
    AsyncStorage.setItem = () => new Promise<void>((resolve, reject) => answers.push({ keep: resolve, refuse: () => reject(new Error('full')) }));
    free = () => void (AsyncStorage.setItem = setItem);
    const two = async (from: string) => {
      answers.length = 0;
      await act(async () => {
        void queue.add('u1', item(`${from}1`));
        void queue.add('u1', item(`${from}2`));
      });
    };
    // Refused late, the first says nothing: the second, kept, holds both.
    await two('a');
    await act(async () => answers[1]!.keep());
    await act(async () => answers[0]!.refuse());
    expect(screen.queryByText(BANNER)).toBeNull();
    // Kept late, the first takes nothing back: the second entry is in memory only.
    await two('b');
    await act(async () => answers[1]!.refuse());
    await act(async () => answers[0]!.keep());
    expect(screen.getByText(BANNER)).toBeTruthy();
    await view.unmount();
  });

  it('the account left: its writes are closed, not refused — nothing said', async () => {
    const view = await render(app('u1'));
    await act(async () => forgetAccount('u1'));
    await act(async () => queue.add('u1', item('a')));
    expect(queue.items).toHaveLength(1);
    expect(screen.queryByText(BANNER)).toBeNull();
    await view.unmount();
  });

  it('said of one account, never to the next', async () => {
    const view = await render(app('u1'));
    free = fillPhone();
    await act(async () => queue.add('u1', item('a')));
    expect(screen.getByText(BANNER)).toBeTruthy();
    await view.rerender(app(null));
    expect(screen.queryByText(BANNER)).toBeNull();
    await view.unmount();
  });

  it('a write answered after the account was left says nothing either', async () => {
    const view = await render(app('u1'));
    const setItem = AsyncStorage.setItem;
    let refuse!: () => void;
    AsyncStorage.setItem = () => new Promise((_resolve, reject) => (refuse = () => reject(new Error('full'))));
    free = () => void (AsyncStorage.setItem = setItem);
    await act(async () => void queue.add('u1', item('a')));
    await view.rerender(app(null));
    await act(async () => refuse());
    expect(screen.queryByText(BANNER)).toBeNull();
    await view.unmount();
  });
});

it('an empty queue refused late undoes nothing written since', async () => {
  const setItem = AsyncStorage.setItem;
  let refuse!: () => void;
  AsyncStorage.setItem = () => new Promise((_resolve, reject) => (refuse = () => reject(new Error('full'))));
  free = () => void (AsyncStorage.setItem = setItem);
  const late = keep('u1', 'journal.queue', []);
  free();
  expect(await keep('u1', 'journal.queue', [item('b')])).toBe('kept');
  refuse();
  expect(await late).toBe('failed');
  expect(await onPhone()).toEqual(['b']);
});

it('a list still holding something, refused: the one kept before stays', async () => {
  await keep('u1', 'journal.queue', [item('a'), item('b')]);
  free = fillPhone();
  expect(await keep('u1', 'journal.queue', [item('b')])).toBe('failed');
  expect(await onPhone()).toEqual(['a', 'b']);
});

it('keep tells its three ends apart', async () => {
  expect(await keep('u1', 'journal.queue', [])).toBe('kept');
  free = fillPhone();
  expect(await keep('u1', 'journal.queue', [])).toBe('failed');
  await forgetAccount('u1');
  expect(await keep('u1', 'journal.queue', [])).toBe('closed');
});
