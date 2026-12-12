'use client';

import { useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForgetWhenDenied } from './use-forget-when-denied';

const CONTRACTS = ['subcontracts'] as const;

/** A sum in what was read: without `budget:read`, the API leaves the key out altogether. */
const holdsMoney = ({ state }: Query): boolean =>
  Array.isArray(state.data) && state.data.some((row: unknown) => typeof row === 'object' && row !== null && ('amount' in row || 'previousAmount' in row));

/**
 * A right on the subcontracts taken away while a screen is open (docs/35):
 *
 * - `reads` gone, nothing of them is kept — contracts, statements, amendments;
 * - `seesMoney` gone, what holds a sum goes at once. The list shown is read
 *   again, without its sums; the histories under it are asked for anew.
 *
 * False only once the rights are read: before, nothing says a right is gone.
 */
export function useForgetContracts({ reads, seesMoney }: { reads: boolean; seesMoney: boolean }): void {
  const queries = useQueryClient();
  useForgetWhenDenied(CONTRACTS, reads);
  useEffect(() => {
    if (!seesMoney) {
      const isList = ({ queryKey }: Query) => queryKey[1] === 'worksite';
      queries.removeQueries({ queryKey: CONTRACTS, predicate: (query) => !isList(query) && holdsMoney(query) });
      void queries.resetQueries({ queryKey: CONTRACTS, predicate: (query) => isList(query) && holdsMoney(query) });
    }
  }, [queries, seesMoney]);
}
