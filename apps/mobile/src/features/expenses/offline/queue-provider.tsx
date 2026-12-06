import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { onWritesResumed, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { retryDelay } from '@/shared/offline/retry';
import { recordExpense, uploadReceipt } from '../api';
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
  retakePhoto(key: string, uri: string): Promise<void>;
  /** Sends one whose photo was lost without it, as the person chose. */
  sendWithoutPhoto(key: string): void;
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
  const online = useOnline();
  const queryClient = useQueryClient();
  const [expenses, setExpenses] = useState<QueuedExpense[]>([]);
  const [dropped, setDropped] = useState(0);
  const current = useRef<{ accountId: string | null; expenses: QueuedExpense[] }>({ accountId, expenses: [] });
  const flushing = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (owner: string, next: QueuedExpense[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.expenses = next;
    setExpenses(next);
    setPendingWrites(SOURCE, waiting(next).length);
    await keepQueue(owner, next);
  }, []);

  const update = useCallback(
    (owner: string, key: string, change: (expense: QueuedExpense) => QueuedExpense | null) =>
      commit(
        owner,
        current.current.expenses.flatMap((expense) => {
          if (expense.key !== key) {
            return [expense];
          }
          const changed = change(expense);
          return changed ? [changed] : [];
        }),
      ),
    [commit],
  );

  const flush = useCallback(async () => {
    if (flushing.current) {
      again.current = true;
      return;
    }
    const owner = current.current.accountId;
    const ticket = writeTicket();
    if (!owner || !ticket || !onlineManager.isOnline()) {
      return;
    }
    flushing.current = true;
    try {
      for (;;) {
        const next = nextDue(current.current.expenses, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          let fileId = next.fileId ?? null;
          if (next.withPhoto && !fileId) {
            // Never sent without its receipt unless the person said so.
            if (!hasPhoto(owner, next.key, SHELF)) {
              await update(owner, next.key, (expense) => ({ ...expense, photoLost: true }));
              continue;
            }
            fileId = await uploadReceipt(next.worksiteId, { uri: photoUri(owner, next.key, SHELF), name: `${next.key}.jpg` }, ticket.signal);
            const sentFile = fileId;
            await update(owner, next.key, (expense) => ({ ...expense, fileId: sentFile }));
          }
          // The receipt took its time: the account may have been left, or the
          // expense given up meanwhile. Neither is recorded.
          if (current.current.accountId !== owner || !stillOpen(ticket)) {
            break;
          }
          if (!current.current.expenses.some((expense) => expense.key === next.key)) {
            continue;
          }
          await recordExpense(next.worksiteId, bodyOf(next, fileId), ticket.signal);
          forgetPhoto(owner, next.key, SHELF);
          await update(owner, next.key, () => null);
          if (current.current.accountId === owner) {
            void queryClient.invalidateQueries({ queryKey: ['expenses', owner] });
          }
        } catch (error) {
          if (!stillOpen(ticket)) {
            break;
          }
          const outcome = outcomeOf(error, next.attempts);
          if (outcome.kind === 'session') {
            break;
          }
          await update(owner, next.key, (expense) => {
            if (outcome.kind === 'refused') {
              return { ...expense, refused: outcome.reason };
            }
            const later = { ...expense, attempts: expense.attempts + 1, nextTryAt: Date.now() + retryDelay(expense.attempts + 1) };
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
          });
          if (current.current.expenses.find((expense) => expense.key === next.key)?.refused === undefined) {
            break;
          }
        }
      }
    } finally {
      flushing.current = false;
      if (again.current) {
        again.current = false;
        void flush();
      }
    }
  }, [queryClient, update]);

  useEffect(() => {
    const mine = current.current;
    mine.accountId = accountId;
    setPendingWrites(SOURCE, 0);
    if (!accountId) {
      return;
    }
    let live = true;
    void readQueue(accountId).then(({ queue, dropped: given }) => {
      if (!live || current.current.accountId !== accountId) {
        return;
      }
      setDropped(given);
      const made = current.current.expenses.filter((expense) => !queue.some((kept) => kept.key === expense.key));
      void commit(accountId, [...queue, ...made]).then(() => flush());
    });
    return () => {
      live = false;
      mine.accountId = null;
    };
  }, [accountId, commit, flush]);

  useEffect(() => onWritesResumed(() => void flush()), [flush]);
  useEffect(() => {
    if (online) {
      void flush();
    }
  }, [online, flush]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void flush();
      }
    });
    return () => listener.remove();
  }, [flush]);
  useEffect(() => {
    const waits = expenses.filter((expense) => expense.refused === undefined && !expense.photoLost && expense.attempts > 0).map((expense) => expense.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    const timer = setTimeout(() => void flush(), Math.max(0, Math.min(...waits) - Date.now()));
    return () => clearTimeout(timer);
  }, [expenses, flush]);

  const record = useCallback(
    async (expense: NewExpense, photo: string | null) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      // The receipt first, moved — never copied: an expense never points at a photo not there.
      if (photo) {
        await keepPhoto(owner, expense.key, photo, SHELF);
      }
      const now = Date.now();
      const queued: QueuedExpense = { ...expense, withPhoto: photo !== null, queuedAt: now, attempts: 0, nextTryAt: now };
      await commit(owner, [...current.current.expenses.filter((kept) => kept.key !== expense.key), queued]);
      void flush();
    },
    [commit, flush],
  );

  const discard = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      if (owner) {
        forgetPhoto(owner, key, SHELF);
        void update(owner, key, () => null);
      }
    },
    [update],
  );

  const restart = useCallback(
    async (key: string) => {
      const owner = current.current.accountId;
      const old = current.current.expenses.find((expense) => expense.key === key);
      if (!owner || !old) {
        return;
      }
      const fresh = randomUUID();
      if (old.withPhoto && hasPhoto(owner, key, SHELF)) {
        await keepPhoto(owner, fresh, photoUri(owner, key, SHELF), SHELF);
      }
      const now = Date.now();
      // Its receipt stays: refused for its key, the first send attached it to nothing.
      const { refused: _refused, ...rest } = old;
      await commit(
        owner,
        current.current.expenses.map((expense) => (expense.key === key ? { ...rest, key: fresh, attempts: 0, nextTryAt: now } : expense)),
      );
      void flush();
    },
    [commit, flush],
  );

  const retakePhoto = useCallback(
    async (key: string, uri: string) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      await keepPhoto(owner, key, uri, SHELF);
      const now = Date.now();
      await update(owner, key, ({ fileId: _gone, photoLost: _lost, ...expense }) => ({ ...expense, withPhoto: true, attempts: 0, nextTryAt: now }));
      void flush();
    },
    [flush, update],
  );

  const sendWithoutPhoto = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      if (owner) {
        const now = Date.now();
        void update(owner, key, ({ fileId: _gone, photoLost: _lost, ...expense }) => ({ ...expense, withPhoto: false, attempts: 0, nextTryAt: now })).then(() => flush());
      }
    },
    [flush, update],
  );

  const acknowledgeDropped = useCallback(() => {
    setDropped(0);
    if (current.current.accountId) {
      void forgetDropped(current.current.accountId);
    }
  }, []);

  const value = useMemo<QueueValue>(
    () => ({ expenses, dropped, acknowledgeDropped, record, discard, restart, retakePhoto, sendWithoutPhoto }),
    [expenses, dropped, acknowledgeDropped, record, discard, restart, retakePhoto, sendWithoutPhoto],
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
