'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { likeYesterday, type IAttendanceDay } from '@chantia/shared';
import { Alert, Button } from '@/shared/ui';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { useFillLikeYesterday, useSourceDay, type LikeYesterdayResult } from '../api/team.queries';

/** « jeudi 4 », in the reader's language: the source day, named in the question. */
function shortDay(date: string, locale: Locale): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'long', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year!, month! - 1, day!)),
  );
}

/**
 * « Comme le jeudi 4 » (docs/02 §3.4, the phone's rule, shared): the last day
 * someone was present on, taken again in one gesture — asked first, with how
 * many and which day. Only the rows not yet tapped are filled; the absent stay
 * to be tapped: they are the differences. Shown on an open day only.
 */
export function LikeYesterday({ worksiteId, today }: { worksiteId: string; today: IAttendanceDay }) {
  const t = useTranslations('team.likeYesterday');
  const locale = useLocale() as Locale;
  const source = useSourceDay(worksiteId, today.date, true);
  const fill = useFillLikeYesterday(worksiteId, today.date);
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<LikeYesterdayResult | null>(null);

  const outcome = result && (
    <Alert tone={result.failed > 0 ? 'danger' : 'success'}>
      {result.failed > 0 ? t('failed', { failed: result.failed, done: result.done }) : t('done', { count: result.done })}
    </Alert>
  );
  if (!source.data) {
    return outcome;
  }
  const taps = likeYesterday(source.data, today, new Set());
  if (taps.length === 0) {
    return outcome;
  }
  const day = shortDay(source.data.date, locale);
  const confirm = () =>
    fill.mutate(taps, {
      onSuccess: (done) => {
        setAsking(false);
        setResult(done);
      },
    });

  return (
    <div className="flex flex-col gap-2">
      {outcome}
      {asking ? (
        <div className="flex flex-col gap-3 rounded-surface border border-border-strong p-3">
          <p className="font-semibold">{t('ask', { count: taps.length, day })}</p>
          <p className="text-sm text-fg-muted">{t('note')}</p>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={fill.isPending} onClick={() => setAsking(false)}>
              {t('no')}
            </Button>
            <Button className="flex-1" variant="primary" disabled={fill.isPending} onClick={confirm}>
              {t('yes')}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          className="self-start"
          onClick={() => {
            setResult(null);
            setAsking(true);
          }}
        >
          {t('button', { day })}
        </Button>
      )}
    </div>
  );
}
