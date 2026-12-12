'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button } from '@/shared/ui';
import { useSession } from '../model/session-provider';

/** The server does not answer: said, tried again on its own — and at once, on demand. */
export function ServerSilent() {
  const t = useTranslations('session');
  const { retrySession } = useSession();
  const [trying, setTrying] = useState(false);
  const retry = async () => {
    setTrying(true);
    await retrySession();
    setTrying(false);
  };
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <Alert tone="signal">{t('unreachable')}</Alert>
      <Button loading={trying} onClick={() => void retry()}>
        {t('retry')}
      </Button>
    </div>
  );
}
