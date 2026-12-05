'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatPk, type ILinearLayer, type IPkStretch } from '@chantia/shared';
import { Alert, Button, EmptyState, Skeleton } from '@/shared/ui';
import type { Locale } from '@/shared/i18n/config';
import { LINEAR_PAGE_SIZE } from '../api/contract.api';
import { useLinearView } from '../api/contract.queries';
import { formatQuantity, stretchOnLine } from '../model/contract-display';

/**
 * The road drawn once per layer — « couche de base, tranche 1 » — the planned
 * stretch outlined, what is done filled, on one line from the first PK of the
 * worksite to its last. Metres only: no price. The line reads from the
 * origin onward, left to right, in Arabic as in French: it is a plan of the
 * road, not a sentence.
 */
export function LinearView({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('contract.linear');
  const [page, setPage] = useState(1);
  const view = useLinearView(worksiteId, page);

  if (view.isPending) {
    return <Skeleton className="h-48" />;
  }
  if (view.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const { layers, extent, total } = view.data;
  if (layers.length === 0 || extent === null) {
    return <EmptyState title={t('empty')} description={t('emptyDescription')} />;
  }
  const pages = Math.max(1, Math.ceil(total / LINEAR_PAGE_SIZE));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 text-xs text-fg-muted">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-6 rounded border-2 border-primary" />
          {t('legendPlanned')}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-6 rounded bg-primary" />
          {t('legendDone')}
        </span>
      </div>

      <ul className="flex flex-col gap-4">
        {layers.map((layer) => (
          <Layer key={layer.taskContractItemId} layer={layer} extent={extent} />
        ))}
      </ul>

      <div dir="ltr" className="flex justify-between font-mono text-xs text-fg-muted">
        <span>PK {formatPk(extent.startM)}</span>
        <span>PK {formatPk(extent.endM)}</span>
      </div>

      {pages > 1 && (
        <nav className="flex items-center justify-between gap-3" aria-label={t('pages')}>
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t('previous')}
          </Button>
          <span className="text-sm text-fg-muted">{t('page', { page, pages })}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            {t('next')}
          </Button>
        </nav>
      )}
    </div>
  );
}

function Layer({ layer, extent }: { layer: ILinearLayer; extent: IPkStretch }) {
  const t = useTranslations('contract.linear');
  const locale = useLocale() as Locale;
  const metres = (value: number) => formatQuantity(value, locale);
  const stretch = (s: IPkStretch) => `PK ${formatPk(s.startM)} → ${formatPk(s.endM)}`;

  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm font-medium" dir="auto">
          {layer.number} · {layer.label}
        </p>
        <p className="text-xs text-fg-muted" dir="auto">
          {layer.taskLabel}
        </p>
      </div>

      <div
        dir="ltr"
        role="img"
        aria-label={[
          layer.planned ? t('planned', { stretch: stretch(layer.planned) }) : t('noPlan'),
          t('done', { metres: metres(layer.doneMetres) }),
        ].join(' — ')}
        className="relative h-6 rounded bg-surface-muted"
      >
        {layer.planned && (
          <span
            title={stretch(layer.planned)}
            className="absolute inset-y-0 rounded border-2 border-primary"
            style={position(layer.planned, extent)}
          />
        )}
        {layer.done.map((done) => (
          <span
            key={done.startM}
            title={stretch(done)}
            className="absolute inset-y-1 rounded bg-primary"
            style={position(done, extent)}
          />
        ))}
      </div>

      <p className="text-xs text-fg-muted">
        {layer.planned ? t('planned', { stretch: stretch(layer.planned) }) : t('noPlan')}
        {' · '}
        {layer.planned && layer.doneWithinPlannedMetres !== null
          ? t('donePlanned', {
              done: metres(layer.doneWithinPlannedMetres),
              planned: metres(layer.planned.endM - layer.planned.startM),
            })
          : t('done', { metres: metres(layer.doneMetres) })}
        {layer.entriesWithoutPk > 0 && (
          <>
            {' · '}
            {t('withoutPk', { count: layer.entriesWithoutPk })}
          </>
        )}
      </p>
    </li>
  );
}

function position(stretch: IPkStretch, extent: IPkStretch) {
  const { left, width } = stretchOnLine(stretch, extent);
  return { left: `${left}%`, width: `${width}%` };
}
