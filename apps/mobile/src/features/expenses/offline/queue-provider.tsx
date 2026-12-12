import { useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { discardFile, forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { recordExpense, uploadReceipt } from '../api';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { bodyOf, LOCAL_ERROR_TRIES, nextDue, outcomeOf, waiting, type QueuedExpense } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

export type NewExpense = Omit<QueuedExpense, 'withPhoto' | 'fileId' | 'photoLost' | 'resent' | 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  /** The account's expenses not yet taken by the API: waiting, or refused. */
  expenses: readonly QueuedExpense[];
  /** Given up past seven days, not yet acknowledged. */
  dropped: number;
  acknowledgeDropped(): void;
  /** Keeps the expense, and its receipt when there is one, then sends it as soon as it can. */
  record(expense: NewExpense, photo: string | null): Promise<void>;
  /** Gives it up: the expense and its receipt leave the phone. */
  discard(key: string): void;
  /** Its key named another entry at the API: sent again as a new one, under a new key, its receipt with it. */
  restart(key: string): Promise<void>;
  /** A new photo for one whose photo was lost. */
  /** One held because the company's space was full, sent again as it is, under its key. */
  retry(key: string): void;
  retakePhoto(key: string, uri: string): Promise<void>;
  /** Sends one whose photo was lost without it, as the person chose. */
  sendWithoutPhoto(key: string): void;
  /** Sends one refused for its machine without naming any, as the person chose: nothing was recorded under its key. */
  sendWithoutMachine(key: string): void;
  /** Sends one refused for its contract outside any, as the person chose, its effect on the cost read. */
  sendOutsideContract(key: string): void;
}

const QueueContext = createContext<QueueValue | null>(null);
const SOURCE = 'expenses';
const SHELF = 'expenses';

/**
 * The expenses, kept on the phone until the API has them, on the receptions'
 * rules (see DeliveryQueueProvider). Its key makes a second send harmless; a
 * receipt no longer on the phone does not hold the expense: it leaves without.
 */
export function ExpenseQueueProvider({ children }: { children: ReactNode }) {
  const { user, status } = useSession();
  const accountId = status === 'signed-in' ? (user?.id ?? null) : null;
  return (
    <AccountQueue key={accountId ?? 'nobody'} accountId={accountId}>
      {children}
    </AccountQueue>
  );
}

function AccountQueue({ accountId, children }: { accountId: string | null; children: ReactNode }) {
  const queryClient = useQueryClient();
  const queue = useWriteQueue<QueuedExpense>(accountId, {
    source: SOURCE,
    // Its kind, its label, its day — never its amount (docs/23 §3).
    describe: (expense): PendingDescription => ({
      queuedAt: expense.queuedAt,
      worksiteId: expense.worksiteId,
      what: 'pending.what.expense',
      detail: expense.label
        ? { key: 'pending.detail.expenseLabelled', values: { type: expense.type, label: expense.label, day: expense.spentOn } }
        : { key: 'pending.detail.expense', values: { type: expense.type, day: expense.spentOn } },
      refusal: expense.refused,
      photoLost: expense.photoLost === true,
      openHref: '/expense',
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (expense) => expense.refused === undefined && !expense.photoLost && expense.attempts > 0,
    send: async (next, { owner, signal, open, find, update }) => {
      let fileId = next.fileId ?? null;
      if (next.withPhoto && !fileId) {
        // Never sent without its receipt unless the person said so.
        if (!hasPhoto(owner, next.key, SHELF)) {
          await update(next.key, (expense) => ({ ...expense, photoLost: true }));
          return 'next';
        }
        fileId = await uploadReceipt(next.worksiteId, { uri: photoUri(owner, next.key, SHELF), name: `${next.key}.jpg` }, signal);
        const sentFile = fileId;
        await update(next.key, (expense) => ({ ...expense, fileId: sentFile }));
      }
      // The receipt took its time: the account may have been left, or the
      // expense given up meanwhile. Neither is recorded.
      // Kept though the cancelled signal stops the send too: a second fence, should that one ever go.
      if (!open()) {
        return 'stop';
      }
      if (!find(next.key)) {
        return 'next';
      }
      await recordExpense(next.worksiteId, bodyOf(next, fileId), signal);
      forgetPhoto(owner, next.key, SHELF);
      return 'sent';
    },
    afterSent: (owner) => void queryClient.invalidateQueries({ queryKey: ['expenses', owner] }),
    failed: (next, error) => {
      const outcome = outcomeOf(error, next.attempts, next.subcontractId !== undefined);
      if (outcome.kind === 'session') {
        return outcome;
      }
      return {
        kind: 'change',
        change: (expense) => {
          if (outcome.kind === 'refused') {
            return { ...expense, refused: outcome.reason };
          }
          const later = tryLater(expense);
          if (outcome.kind === 'retry') {
            return later;
          }
          // Its receipt's file refused — purged while the phone was late, or
          // held as another expense's (409, answered after the key: nothing
          // recorded under it): sent again from the phone on the next send, a few times, not
          // without end. Gone from the phone, the person chooses (photoLost).
          const resent = (expense.resent ?? 0) + 1;
          if (!expense.withPhoto || resent >= LOCAL_ERROR_TRIES) {
            return { ...expense, resent, refused: 'expense.errors.receiptFileId' };
          }
          const { fileId: _refused, ...rest } = later;
          return { ...rest, resent };
        },
      };
    },
  });
  const { items: expenses, dropped, acknowledgeDropped, owner, current, add, update, flush } = queue;

  const record = useCallback(
    async (expense: NewExpense, photo: string | null) => {
      const who = owner();
      if (!who) {
        if (photo) discardFile(photo);
        return;
      }
      // The receipt first, moved — never copied: an expense never points at a photo not there.
      if (photo) {
        await keepPhoto(who, expense.key, photo, SHELF);
      }
      const now = Date.now();
      await add(who, { ...expense, withPhoto: photo !== null, queuedAt: now, attempts: 0, nextTryAt: now });
    },
    [owner, add],
  );

  const discard = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        forgetPhoto(who, key, SHELF);
        void update(who, key, () => null);
      }
    },
    [owner, update],
  );

  const restart = useCallback(
    async (key: string) => {
      const who = owner();
      const old = current().find((expense) => expense.key === key);
      if (!who || !old) {
        return;
      }
      const fresh = randomUUID();
      if (old.withPhoto && hasPhoto(who, key, SHELF)) {
        await keepPhoto(who, fresh, photoUri(who, key, SHELF), SHELF);
      }
      const now = Date.now();
      // Its receipt stays: refused for its key, the first send attached it to nothing.
      const { refused: _refused, ...rest } = old;
      await update(who, key, () => ({ ...rest, key: fresh, attempts: 0, nextTryAt: now }));
      void flush();
    },
    [owner, current, flush, update],
  );

  const retakePhoto = useCallback(
    async (key: string, uri: string) => {
      const who = owner();
      if (!who) {
        // The session ended meanwhile: the photo just taken is no one's.
        discardFile(uri);
        return;
      }
      await keepPhoto(who, key, uri, SHELF);
      const now = Date.now();
      await update(who, key, ({ fileId: _gone, photoLost: _lost, ...expense }) => ({ ...expense, withPhoto: true, attempts: 0, nextTryAt: now }));
      void flush();
    },
    [owner, flush, update],
  );

  const retry = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        const now = Date.now();
        void update(who, key, (expense) => {
          if (expense.refused !== STORAGE_FULL_NOTE) {
            return expense;
          }
          const { refused: _refused, ...rest } = expense;
          return { ...rest, attempts: 0, nextTryAt: now };
        }).then(() => flush());
      }
    },
    [owner, flush, update],
  );

  const sendWithoutPhoto = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        const now = Date.now();
        void update(who, key, (expense) => {
          // Nothing recorded under its key: its photo never left, or was refused. After a send without an answer, never changed.
          if (!expense.photoLost && expense.refused !== STORAGE_FULL_NOTE) {
            return expense;
          }
          const { fileId: _gone, photoLost: _lost, refused: _refused, ...rest } = expense;
          return { ...rest, withPhoto: false, attempts: 0, nextTryAt: now };
        }).then(() => flush());
      }
    },
    [owner, flush, update],
  );

  const sendWithout = useCallback(
    (key: string, field: 'equipmentId' | 'subcontractId') => {
      const who = owner();
      if (who) {
        const now = Date.now();
        void update(who, key, (expense) => {
          // Only one refused for it, as it stands when changed: one on its way, or refused for anything else, stays as it is.
          if (expense.refused !== `expense.errors.${field}`) {
            return expense;
          }
          const { [field]: _gone, refused: _refused, ...rest } = expense;
          return { ...rest, attempts: 0, nextTryAt: now };
        }).then(() => flush());
      }
    },
    [owner, flush, update],
  );
  const sendWithoutMachine = useCallback((key: string) => sendWithout(key, 'equipmentId'), [sendWithout]);
  const sendOutsideContract = useCallback((key: string) => sendWithout(key, 'subcontractId'), [sendWithout]);

  const value = useMemo<QueueValue>(
    () => ({ expenses, dropped, acknowledgeDropped, record, discard, restart, retry, retakePhoto, sendWithoutPhoto, sendWithoutMachine, sendOutsideContract }),
    [expenses, dropped, acknowledgeDropped, record, discard, restart, retry, retakePhoto, sendWithoutPhoto, sendWithoutMachine, sendOutsideContract],
  );
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useExpenseQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useExpenseQueue outside ExpenseQueueProvider');
  }
  return value;
}
