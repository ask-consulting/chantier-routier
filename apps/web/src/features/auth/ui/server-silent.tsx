'use client';

import { useTranslations } from 'next-intl';
import { Alert, Button } from '@/shared/ui';
import { useSession, type Silence } from '../model/session-provider';

/**
 * The server has not said whose session this is. Slow, it is waited for:
 * nothing to press. Without an answer, it is asked again on its own — and at
 * once, on demand.
 */
export function ServerSilent() {
  const { silence, retrySession } = useSession();
  return <SilentNotice now={silence ?? 'failed'} onRetry={() => void retrySession()} />;
}

/** Those words for any page that opens by itself once the server answers. */
export function SilentNotice({ now, onRetry }: { now: Silence; onRetry: () => void }) {
  const t = useTranslations('session');
  const slow = now === 'slow';
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <Alert tone="signal">{t(slow ? 'slow' : 'unreachable')}</Alert>
      {!slow && (
        <Button loading={now === 'asking'} onClick={onRetry}>
          {t('retry')}
        </Button>
      )}
    </div>
  );
}
