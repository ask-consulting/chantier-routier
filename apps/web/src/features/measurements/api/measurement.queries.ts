'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IAdjustMeasurementLine, IMeasurementStatement } from '@chantia/shared';
import {
  adjustLine,
  createStatement,
  deleteStatement,
  fetchStatement,
  fetchStatements,
  measurementKeys,
  resetLine,
  transition,
  type Transition,
} from './measurement.api';

export function useStatements(worksiteId: string) {
  return useQuery({ queryKey: measurementKeys.list(worksiteId), queryFn: () => fetchStatements(worksiteId) });
}

export function useStatement(id: string) {
  return useQuery({ queryKey: measurementKeys.one(id), queryFn: () => fetchStatement(id) });
}

/** A write's answer is the statement as it now stands: kept as is, and the lists read again. */
function useWrite<A>(write: (args: A) => Promise<IMeasurementStatement>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (statement) => {
      queryClient.setQueryData(measurementKeys.one(statement.id), statement);
      return queryClient.invalidateQueries({ queryKey: measurementKeys.list(statement.worksiteId) });
    },
  });
}

export function useCreateStatement(worksiteId: string) {
  return useWrite((periodEnd: string) => createStatement(worksiteId, periodEnd));
}

export function useAdjustLine(id: string) {
  return useWrite(({ contractItemId, data }: { contractItemId: string; data: IAdjustMeasurementLine }) => adjustLine(id, contractItemId, data));
}

export function useResetLine(id: string) {
  return useWrite(({ contractItemId, version }: { contractItemId: string; version: number }) => resetLine(id, contractItemId, version));
}

export function useTransition(id: string) {
  return useWrite((change: Transition) => transition(id, change));
}

export function useDeleteStatement(statement: IMeasurementStatement) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteStatement(statement.id, statement.version),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: measurementKeys.one(statement.id) });
      return queryClient.invalidateQueries({ queryKey: measurementKeys.list(statement.worksiteId) });
    },
  });
}
