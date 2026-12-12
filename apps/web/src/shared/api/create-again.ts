'use client';

import { useCallback, useRef } from 'react';
import { ApiError } from '@/shared/api/http-client';
import { useSendOnce, type SendOnce } from '@/shared/api/send-once';
import { savedNothing } from '@/shared/lib/request-id';

/** Not sent: the list read again holds one that reads as a send left without an answer. */
export class FoundAgainError<Row> extends Error {
  constructor(readonly row: Row) {
    super('One like it is in the list');
  }
}

/** Not sent: a send was left without an answer, and the list could not be read again. */
export class ListUnreadError extends Error {
  constructor() {
    super('The list could not be read again');
  }
}

/** What a failed creation leaves unknown, a key under `common`; null when it was plainly refused. */
export function leftUnknown(error: unknown): 'foundAgain' | 'listUnread' | 'maybeSaved' | null {
  if (error === null) {
    return null;
  }
  if (error instanceof FoundAgainError) {
    return 'foundAgain';
  }
  if (error instanceof ListUnreadError) {
    return 'listUnread';
  }
  return savedNothing(error) ? null : 'maybeSaved';
}

export const foundRow = <Row>(error: unknown): Row | null => (error instanceof FoundAgainError ? (error.row as Row) : null);

/** Two texts that read the same: case and spaces aside, nothing and blank alike. */
export const readsAs = (one: string | null | undefined, other: string | null | undefined): boolean => asRead(one) === asRead(other);
const asRead = (text: string | null | undefined) => (text ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/** As `readsAs`, but a box left empty says nothing: only one that was filled tells another apart. */
export const agrees = (sent: string | null | undefined, kept: string | null | undefined): boolean => asRead(sent) === '' || readsAs(sent, kept);

interface Sends<Data> {
  /** The id each content goes under: the same content, the same id. */
  ids: Map<string, string>;
  /** Sent, and nobody knows what became of them. */
  unanswered: Map<string, Data>;
}
const none = <Data>(): Sends<Data> => ({ ids: new Map(), unanswered: new Map() });

export type Creation<Data, Row> = SendOnce<Row | null, Error, Data, unknown> & {
  /** The one found is another's: the next send goes without looking for it, under a new id. */
  another: () => void;
  /** The form is closed: what it sent is no longer its own. */
  forget: () => void;
};

/**
 * A creation the API keeps no lasting key of (`createOnce`), pressed again by
 * hand after an answer was lost. While the form stays open:
 *
 * - the same content goes under the same id — the API's mark then stops it,
 *   for the two minutes it lasts;
 * - past a send without an answer, the list is read before anything more is
 *   sent. One that reads as what was sent is in it: nothing goes, the person
 *   says which it is (`FoundAgainError`). Unread, nothing goes either.
 *
 * `find` looks for what was **sent**, not for what the boxes hold by then.
 */
export function useCreation<Data, Row>({
  create,
  find,
  onSuccess,
  readAgain,
}: {
  create: (data: Data, sendId: string) => Promise<Row | null>;
  find: (sent: Data) => Promise<Row | undefined>;
  onSuccess: () => unknown;
  /** It may be there: the list says so before anyone enters it again. */
  readAgain: () => unknown;
}): Creation<Data, Row> {
  const sends = useRef<Sends<Data>>(none());
  const forget = useCallback(() => {
    sends.current = none();
  }, []);

  const mutation = useSendOnce<Row | null, Error, Data>({
    mutationFn: async (data) => {
      const { ids, unanswered } = sends.current;
      for (const sent of unanswered.values()) {
        const row = await find(sent).catch(() => {
          throw new ListUnreadError();
        });
        if (row) {
          throw new FoundAgainError(row);
        }
      }
      const content = JSON.stringify(data);
      const sendId = ids.get(content) ?? crypto.randomUUID();
      ids.set(content, sendId);
      try {
        const created = await create(data, sendId);
        forget();
        return created;
      } catch (error) {
        if (!savedNothing(error)) {
          unanswered.set(content, data);
        }
        // The API's own 500: that run has ended, and the list will say what it left. Its id would only be refused.
        if (error instanceof ApiError && error.status === 500) {
          ids.delete(content);
        }
        throw error;
      }
    },
    onSuccess,
    onError: (error) => {
      if (leftUnknown(error) === 'maybeSaved') {
        void readAgain();
      }
    },
  });
  return { ...mutation, another: forget, forget };
}
