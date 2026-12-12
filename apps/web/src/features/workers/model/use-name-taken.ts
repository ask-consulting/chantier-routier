'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { tellApart } from '@chantia/shared';
import { fetchWorkers } from '../api/worker.api';
import { workerKeys } from '../api/worker.keys';
import { SEARCH_DEBOUNCE_MS } from './use-worker-filters';

/**
 * Whether another active worker already has this name, read as the pickers
 * read it (`tellApart`). Advice only: two people may share a name, so a read
 * that fails, or has not come yet, says nothing and holds nothing.
 *
 * `asks` is closed while the form is sent: the list read again after the
 * write would find the worker just created.
 */
export function useNameTaken(name: string, self: string | null, asks: boolean): boolean {
  const typed = name.trim().replace(/\s+/g, ' ');
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSettled(typed), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const params = { search: settled, active: true, limit: 100 };
  const found = useQuery({
    queryKey: workerKeys.list(params),
    queryFn: () => fetchWorkers(params),
    enabled: asks && settled !== '' && settled === typed,
  });
  // Compared with what is typed now, not with what was asked: the last list never speaks of a name since changed.
  return asks && (found.data?.items ?? []).some((worker) => worker.id !== self && tellApart([{ name: typed }, { name: worker.name }])[0]?.alike === true);
}
