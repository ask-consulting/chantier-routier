'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { translated, type IDelivery } from '@chantia/shared';
import { Button } from '@/shared/ui';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { fetchDeliveryNote } from '../api/purchase.api';

/**
 * What came against one order, delivery by delivery: when, under which
 * supplier's note, how much of each line — and the photo of that note, its
 * paper trail (docs/02 §3.3).
 */
export function OrderDeliveries({ deliveries }: { deliveries: readonly IDelivery[] }) {
  const t = useTranslations('purchases');
  const locale = useLocale() as Locale;
  if (deliveries.length === 0) {
    return null;
  }
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3" aria-label={t('deliveries')}>
      <h4 className="text-sm font-semibold">{t('deliveries')}</h4>
      <ul className="flex flex-col gap-2">
        {deliveries.map((delivery) => (
          <li key={delivery.id} className="flex flex-col gap-1 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                {t('deliveredOnDate', { date: formatDate(delivery.deliveredOn, locale) })}
                {delivery.noteNumber && (
                  <span className="text-fg-muted">
                    {' · '}
                    {t('noteNumbered')} <span dir="ltr">{delivery.noteNumber}</span>
                  </span>
                )}
              </span>
              {delivery.hasNotePhoto ? <NoteLink id={delivery.id} /> : <span className="text-fg-muted">{t('noNotePhoto')}</span>}
            </div>
            <p className="text-fg-muted">
              {delivery.lines
                .map((line) => `${line.label ?? translated(line.labels, locale, line.orderLineId)} : ${line.quantity} ${line.unit}`)
                .join(' · ')}
            </p>
            {delivery.notes && <p className="text-fg-muted">{delivery.notes}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The note's photo, through a link the API signs for a few minutes: asked for
 * on the click, then offered as a link — opened by the person's own click, so
 * no popup blocker stands in the way.
 */
function NoteLink({ id }: { id: string }) {
  const t = useTranslations('purchases');
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [failed, setFailed] = useState<'gone' | 'retry' | null>(null);
  const [pending, setPending] = useState(false);

  // Signed for a few minutes: past that, the link would lead to the store's
  // own error page. It goes, and the button comes back to ask for a new one.
  useEffect(() => {
    if (!link) {
      return undefined;
    }
    const timer = setTimeout(() => setLink(null), Math.max(0, Date.parse(link.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [link]);

  if (failed === 'gone') {
    return <span className="text-fg-muted">{t('notePhotoGone')}</span>;
  }
  if (link) {
    return (
      <a href={link.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">
        {t('openNotePhoto')}
      </a>
    );
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      loading={pending}
      onClick={async () => {
        setPending(true);
        setFailed(null);
        try {
          setLink(await fetchDeliveryNote(id));
        } catch (error) {
          // The API's one 404: no photo to read, whatever the reason.
          setFailed(error instanceof ApiError && error.status === 404 ? 'gone' : 'retry');
        } finally {
          setPending(false);
        }
      }}
    >
      {failed === 'retry' ? t('notePhotoFailed') : t('notePhoto')}
    </Button>
  );
}
