'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/shared/i18n/config';
import { formatFileSize } from '@/shared/lib/format';
import { Alert, Card, Skeleton } from '@/shared/ui';
import { useStorageUsage } from '../api/organization.queries';

/** A size inside a sentence of either direction: it keeps its place. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * The company's space running out, said to whoever manages it, before a file
 * is refused on a worksite. Nothing otherwise: not read yet, unreadable, or
 * with room enough. Said « full or nearly »: the API counts a tender's drafts
 * here and not for a photo, so one may still pass.
 */
export function StorageNotice() {
  const t = useTranslations('organization.storage');
  const usage = useStorageUsage();
  const level = usage.isError ? undefined : usage.data?.level;
  if (level !== 'low' && level !== 'full') {
    return null;
  }
  return (
    <Alert tone={level === 'full' ? 'danger' : 'signal'}>
      {t(level)}{' '}
      <Link href="/settings/organization" className="font-medium underline">
        {t('see')}
      </Link>
    </Alert>
  );
}

/** Paramètres › Entreprise › Organisation: what the files take, and what is left of the space. */
export function StorageUsage() {
  const t = useTranslations('organization.storage');
  const locale = useLocale() as Locale;
  const usage = useStorageUsage();
  const size = (bytes: number) => isolate(formatFileSize(bytes, locale));
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      {usage.isPending && <Skeleton className="h-6 w-48" />}
      {usage.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {usage.data && !usage.isError && (
        <>
          <p className="font-medium tabular-nums">{t('used', { used: size(usage.data.usedBytes), limit: size(usage.data.limitBytes) })}</p>
          {usage.data.level !== 'ok' && <Alert tone={usage.data.level === 'full' ? 'danger' : 'signal'}>{t(usage.data.level)}</Alert>}
          <p className="text-sm text-fg-muted">
            {t('what')} {t('kept')}
          </p>
        </>
      )}
    </Card>
  );
}
