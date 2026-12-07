import { CONTROL_CHECKED_AT_BACK_DAYS } from '@chantia/shared';
import { digestOf } from '@shared/digest/request-digest';

const DAY = 86_400_000;

/**
 * The phone's time of a check, brought within bounds: never after the server
 * received it, `CONTROL_CHECKED_AT_BACK_DAYS` before it at most. Never refused.
 */
export function boundCheckedAt(sent: Date, receivedAt: Date): { checkedAt: Date; adjusted: boolean } {
  const earliest = new Date(receivedAt.getTime() - CONTROL_CHECKED_AT_BACK_DAYS * DAY);
  if (sent > receivedAt) {
    return { checkedAt: receivedAt, adjusted: true };
  }
  if (sent < earliest) {
    return { checkedAt: earliest, adjusted: true };
  }
  return { checkedAt: sent, adjusted: false };
}

/** What a check's request said, as sent — its task in the address, its time before it is brought within bounds. */
export interface SentCheck {
  taskId: string;
  result: string;
  comment: string | null;
  /** In their order. */
  photoFileIds: string[];
  checkedAt: string;
}

/** The digest a replay of a check is recognised by. */
export function checkDigest(check: SentCheck): string {
  return digestOf(check);
}
