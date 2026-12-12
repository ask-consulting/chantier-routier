'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { IMyWorksite } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { useSession } from '@/features/auth';
import { useMyWorksite, useMyWorksites } from '../api/my-worksites.queries';
import { chooseWorksite, rememberWorksite } from './current-worksite';

interface CurrentWorksiteValue {
  /** The worksite shown, or null while it loads — or when there is none. */
  worksite: IMyWorksite | null;
  /** Its id, known before the worksite itself: the pages fetch in parallel with it. */
  id: string | null;
  /** The worksites one can switch to. */
  worksites: readonly IMyWorksite[];
  /** Still finding out which worksite to show. */
  isPending: boolean;
  /** The chosen worksite is gone, or not the reader's to see. */
  isMissing: boolean;
  isError: boolean;
  select: (id: string) => void;
  /** Forgets the choice, back to the first of the list. */
  reset: () => void;
}

const CurrentWorksiteContext = createContext<CurrentWorksiteValue | null>(null);

/**
 * Holds the current worksite for the whole interface.
 *
 * The choice is read from the cookie by the layout, on the server, and handed
 * in: the first paint already knows it. Without one, the first worksite of the
 * reader's list — the list is sorted at risk first, so that is where to look.
 */
export function CurrentWorksiteProvider({
  initialId,
  children,
}: {
  initialId: string | null;
  children: ReactNode;
}) {
  const { user, loading, unreachable } = useSession();
  const [chosen, setChosen] = useState(initialId);
  // Nobody signed in: whoever is next, in this same page, may be of another company. Not while the
  // server does not say who: the page then opens as a load that took longer.
  if (!loading && !unreachable && user === null && chosen !== null) {
    setChosen(null);
  }
  const list = useMyWorksites(user !== null);
  const id = user ? chooseWorksite(chosen, list.data) : null;
  const current = useMyWorksite(id);

  const select = useCallback((next: string) => {
    rememberWorksite(next);
    setChosen(next);
  }, []);
  const reset = useCallback(() => {
    rememberWorksite(null);
    setChosen(null);
  }, []);

  // Gone (404), or no longer readable at all (403: worksite:read taken away everywhere): the same way back to the list.
  const missing = current.error instanceof ApiError && (current.error.status === 404 || current.error.status === 403);
  // The list refused (403: worksite:read nowhere any more): no worksite to reach — said as an empty list, never a dead end.
  const listRefused = list.error instanceof ApiError && list.error.status === 403;
  const value = useMemo<CurrentWorksiteValue>(
    () => ({
      worksite: current.data ?? null,
      id,
      worksites: list.data ?? [],
      isPending: id === null ? list.isPending : current.isPending,
      isMissing: missing,
      isError: id === null ? list.isError && !listRefused : current.isError,
      select,
      reset,
    }),
    [current.data, current.isPending, current.isError, id, list, missing, listRefused, select, reset],
  );

  return <CurrentWorksiteContext.Provider value={value}>{children}</CurrentWorksiteContext.Provider>;
}

export function useCurrentWorksite(): CurrentWorksiteValue {
  const value = useContext(CurrentWorksiteContext);
  if (!value) {
    throw new Error('useCurrentWorksite needs a CurrentWorksiteProvider above it');
  }
  return value;
}
