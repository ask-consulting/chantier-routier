import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@chantia/shared';
import { lastWorksite } from '@/features/attendance/last-worksite';
import { readAgain } from '@/shared/api/query-client';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { deliveryKeys, fetchNoteLink, fetchOrders, fetchRecentDeliveries } from './api';
import { receivableOrders, type ReceivableOrder } from './model/delivery';
import { keepOrders, readOrders } from './offline/storage';

/**
 * The orders a truck may bring, quantities only. Kept on the phone as read —
 * without a price, which `fetchOrders` drops on arrival — so a reception can
 * be counted without network; offline, the last ones read, and when.
 */
export function useReceivableOrders(accountId: string, worksiteId: string | null, allowed: boolean) {
  return useQuery({
    queryKey: deliveryKeys.orders(accountId, worksiteId ?? ''),
    queryFn: (): Promise<Read<ReceivableOrder[]>> =>
      fromApiOrPhone(
        async () => receivableOrders(await fetchOrders(worksiteId!)),
        (orders) => keepOrders(accountId, worksiteId!, orders),
        (orders) => orders,
        () => readOrders(accountId, worksiteId!),
      ),
    enabled: allowed && worksiteId !== null,
    networkMode: 'always',
    gcTime: 60_000,
  });
}

/** Online only: the past deliveries are the API's. */
export function useRecentDeliveries(accountId: string, worksiteId: string, allowed: boolean) {
  return useQuery({
    queryKey: deliveryKeys.recent(accountId, worksiteId),
    queryFn: () => fetchRecentDeliveries(worksiteId),
    enabled: allowed,
    gcTime: 60_000,
  });
}

/** The worksite the person last worked on — where a truck most likely is. */
export function useLastWorksite(accountId: string) {
  return useQuery({ queryKey: ['deliveries', accountId, 'last-worksite'], queryFn: () => lastWorksite(accountId), networkMode: 'always' });
}

/** A link of a few minutes to a note's photo: asked when shown, never kept. */
export function useNoteLink(accountId: string, deliveryId: string) {
  return useQuery({
    queryKey: ['deliveries', accountId, 'note', deliveryId],
    queryFn: () => fetchNoteLink(deliveryId),
    gcTime: 0,
    staleTime: 0,
    // A 404 is the API's one answer for « no photo to read »: asking again changes nothing.
    retry: (failures, error) => !isGone(error) && readAgain(failures, error),
  });
}

/** The note's photo is not there, whatever the reason (`GET /deliveries/:id/note`). */
export function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
