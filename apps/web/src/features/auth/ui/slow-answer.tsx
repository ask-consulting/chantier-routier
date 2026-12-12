'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { SLOW_AFTER_MS } from '@/shared/api/session-call';
import { Alert } from '@/shared/ui';

/** A call that takes long is said to, and goes on: whoever waits must not press again, nor leave. */
export function SlowAnswer({ pending }: { pending: boolean }) {
  const t = useTranslations('session');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) {
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);
  return slow ? <Alert tone="signal">{t('slow')}</Alert> : null;
}
