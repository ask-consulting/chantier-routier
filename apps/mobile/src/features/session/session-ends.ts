import { forgetWorksite } from '@/features/attendance/last-worksite';
import type { SessionEnd } from '@/shared/api/session';
import { forgetAccount } from '@/shared/offline/device-store';
import { stopWrites } from '@/shared/offline/outbox';
import { forgetAccountPhotos, sweepPhotoCaches } from '@/shared/offline/photo-store';

/**
 * What the phone kept for the account goes with it: when the person signs
 * out or moves to another company — the roll call not yet sent included,
 * after the person has said so. An expired session keeps it for the same
 * account, who signs in again.
 */
function forgetAll(accountId: string | null): void {
  void forgetWorksite();
  sweepPhotoCaches();
  if (accountId) {
    void forgetAccount(accountId);
    forgetAccountPhotos(accountId);
  }
}

/**
 * A session ended — signed out, expired, revoked. Whatever the reason, no send
 * of that session goes on, nor is tried again under the next one: the queues
 * resume when an account opens.
 */
export function sessionEnded(reason: SessionEnd, accountId: string | null, clearCache: () => void): void {
  stopWrites();
  clearCache();
  if (reason === 'signed-out') {
    forgetAll(accountId);
  }
}

/** Moved to another company: the previous account's data goes. */
export function sessionSwitched(previousAccountId: string | null, clearCache: () => void): void {
  clearCache();
  forgetAll(previousAccountId);
}
