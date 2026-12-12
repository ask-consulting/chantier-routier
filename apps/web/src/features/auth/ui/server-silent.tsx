'use client';

import { useTranslations } from 'next-intl';
import { Alert, Button } from '@/shared/ui';
import { useSession } from '../model/session-provider';

/**
 * The server has not said whose session this is. Slow, it is waited for:
 * nothing to press. Without an answer, it is asked again on its own — and at
 * once, on demand.
 */
export function ServerSilent() {
  const t = useTranslations('session');
  const { silence, retrySession } = useSession();
  const slow = silence === 'slow';
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <Alert tone="signal">{t(slow ? 'slow' : 'unreachable')}</Alert>
      {!slow && (
        <Button loading={silence === 'asking'} onClick={() => void retrySession()}>
          {t('retry')}
        </Button>
      )}
    </div>
  );
}
