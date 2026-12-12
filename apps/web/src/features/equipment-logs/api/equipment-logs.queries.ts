'use client';

import { useQuery } from '@tanstack/react-query';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { monthBounds } from '../model/log-days';
import { fetchEquipmentLogs } from './equipment-logs.api';

export const equipmentLogKeys = {
  all: ['equipment-logs'] as const,
  worksite: (worksiteId: string) => [...equipmentLogKeys.all, worksiteId] as const,
  month: (worksiteId: string, month: string) => [...equipmentLogKeys.worksite(worksiteId), month] as const,
};

/** A month of the worksite's logs; the right taken back, every month read is forgotten. */
export function useEquipmentLogs(worksiteId: string, month: string, allowed: boolean) {
  useForgetWhenDenied(equipmentLogKeys.worksite(worksiteId), allowed);
  const { from, to } = monthBounds(month);
  return useQuery({
    queryKey: equipmentLogKeys.month(worksiteId, month),
    queryFn: () => fetchEquipmentLogs(worksiteId, from, to),
    enabled: allowed,
  });
}
