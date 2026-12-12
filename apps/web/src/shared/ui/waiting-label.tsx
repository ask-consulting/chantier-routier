'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';

const subscribe = (listener: () => void) => onlineManager.subscribe(listener);

/**
 * The words of a button whose action is in flight. With no network the send
 * has not left — react-query holds it until the network is back: said, rather
 * than a spinner that turns without a word.
 */
export function WaitingLabel({ children }: { children: ReactNode }) {
  const t = useTranslations('common');
  const online = useSyncExternalStore(subscribe, () => onlineManager.isOnline(), () => true);
  return online ? children : t('waitingForNetwork');
}
