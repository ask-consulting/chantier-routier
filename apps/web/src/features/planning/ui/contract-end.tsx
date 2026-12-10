'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';

/**
 * What the dashed line is, said in words above the chart — read out by a
 * screen reader, which never sees the line itself.
 */
export function ContractEndLegend({ day }: { day: string }) {
  const t = useTranslations('planning.contractEnd');
  const locale = useLocale() as Locale;
  return (
    <p className="mb-2 flex items-center gap-2 text-xs text-fg-muted" dir="auto">
      <span aria-hidden className="h-4 border-s-2 border-dashed border-fg" />
      {t('legend', { day: formatDate(day, locale) })}
    </p>
  );
}

/** A line ending after the market's last day: a sign, and its words for whoever cannot see it. */
export function EndsLate() {
  const t = useTranslations('planning.contractEnd');
  return (
    <span className="ms-1 shrink-0 text-danger" title={t('endsLate')}>
      <span aria-hidden>⚠</span>
      <span className="sr-only">{t('endsLate')}</span>
    </span>
  );
}
