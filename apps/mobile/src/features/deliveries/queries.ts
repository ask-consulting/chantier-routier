import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IDelivery } from '@chantia/shared';
import { useRef } from 'react';
import { lastWorksite } from '@/features/attendance/last-worksite';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { deliveryKeys, fetchNoteLink, fetchOrders, fetchRecentDeliveries, recordDelivery, uploadNotePhoto } from './api';
import { deliveryOf, receivableOrders, type ReceivableOrder } from './model/delivery';

/** Online only, in memory a minute after the screen closes: orders move with every truck. */
export function useReceivableOrders(accountId: string, worksiteId: string | null, allowed: boolean) {
  return useQuery({
    queryKey: deliveryKeys.orders(accountId, worksiteId ?? ''),
    queryFn: async () => receivableOrders(await fetchOrders(worksiteId!)),
    enabled: allowed && worksiteId !== null,
    gcTime: 60_000,
  });
}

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
  return useQuery({ queryKey: ['deliveries', accountId, 'note', deliveryId], queryFn: () => fetchNoteLink(deliveryId), gcTime: 0, staleTime: 0 });
}

export interface Reception {
  order: ReceivableOrder;
  quantities: Record<string, string>;
  deliveredOn: string;
  noteNumber: string;
  photo: PreparedPhoto | null;
  /** Chosen once per reception, sent with every try. */
  clientId: string;
}

/**
 * Records a delivery: the note's photo first, then the delivery pointing at it.
 * A photo already sent — the delivery failed after it — is sent again only if
 * it was retaken: on a retry, the file already on the worksite is the one used.
 */
export function useRecordDelivery(accountId: string, worksiteId: string) {
  const client = useQueryClient();
  // The photo sent and its file, until the delivery that points at it is recorded.
  const sent = useRef<{ uri: string; fileId: string } | null>(null);
  return useMutation({
    mutationFn: async ({ order, quantities, deliveredOn, noteNumber, photo, clientId }: Reception): Promise<IDelivery> => {
      let fileId: string | null = null;
      if (photo) {
        if (sent.current?.uri === photo.uri) {
          fileId = sent.current.fileId;
        } else {
          fileId = await uploadNotePhoto(worksiteId, photo);
          sent.current = { uri: photo.uri, fileId };
        }
      }
      const delivery = await recordDelivery(order.id, deliveryOf(order, quantities, deliveredOn, noteNumber, fileId, clientId));
      sent.current = null;
      return delivery;
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: deliveryKeys.orders(accountId, worksiteId) });
      void client.invalidateQueries({ queryKey: deliveryKeys.recent(accountId, worksiteId) });
    },
  });
}
