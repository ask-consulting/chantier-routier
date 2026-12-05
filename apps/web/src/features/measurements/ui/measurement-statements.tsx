'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import { Alert, Badge, Button, ButtonLink, Dialog, EmptyState, Field, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { CreateIcon } from '@/shared/lib/icons';
import { formatDate } from '@/shared/lib/format';
import { today } from '@/shared/lib/typed';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { useCreateStatement, useStatements } from '../api/measurement.queries';
import { refusal, STATUS_TONE } from '../model/measurement-display';

/**
 * A worksite's measurement statements, latest first. The company draws the
 * next one up; an outside party sees those submitted to it and those signed —
 * the API sends no draft.
 */
export function MeasurementStatements({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('measurements');
  const locale = useLocale() as Locale;
  const statements = useStatements(worksiteId);
  const canManage = usePermission(Permission.MEASUREMENT_MANAGE, worksiteId);
  const [drawing, setDrawing] = useState(false);

  const add = canManage && (
    <Button variant="primary" onClick={() => setDrawing(true)}>
      <CreateIcon className="size-4 shrink-0" aria-hidden />
      {t('new')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-section">
      {add && <div className="flex justify-end">{add}</div>}
      {drawing && <NewStatementDialog worksiteId={worksiteId} onClose={() => setDrawing(false)} />}
      {statements.isPending && <Skeleton className="h-24" />}
      {statements.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {statements.data?.length === 0 && <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} action={add} />}
      {statements.data && statements.data.length > 0 && (
        <Table>
          <THead>
            <tr>
              <TH>{t('number')}</TH>
              <TH>{t('period')}</TH>
              <TH>{t('status')}</TH>
              <TH />
            </tr>
          </THead>
          <tbody>
            {statements.data.map((statement) => (
              <TRow key={statement.id}>
                <TD className="font-medium tabular-nums">{t('numbered', { number: statement.number })}</TD>
                <TD className="whitespace-nowrap">
                  {t('periodRange', { start: formatDate(statement.periodStart, locale), end: formatDate(statement.periodEnd, locale) })}
                </TD>
                <TD>
                  <Badge tone={STATUS_TONE[statement.status]}>{t(`statuses.${statement.status}`)}</Badge>
                </TD>
                <TD className="text-end">
                  <ButtonLink
                    variant="ghost"
                    size="sm"
                    href={`/measurements/${statement.id}`}
                    aria-label={t('openNumbered', { number: statement.number })}
                  >
                    {t('open')}
                  </ButtonLink>
                </TD>
              </TRow>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/** The next statement, to the day given: it starts the day after the last one. */
function NewStatementDialog({ worksiteId, onClose }: { worksiteId: string; onClose: () => void }) {
  const t = useTranslations('measurements');
  const tForm = useTranslations('form.errors');
  const router = useRouter();
  const create = useCreateStatement(worksiteId);
  const [periodEnd, setPeriodEnd] = useState(today());
  const why = refusal(create.error, (key) => tForm.has(key));

  return (
    <Dialog
      open
      size="sm"
      title={t('new')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={create.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={create.isPending}
            disabled={!periodEnd}
            onClick={() => create.mutate(periodEnd, { onSuccess: (statement) => router.push(`/measurements/${statement.id}`) })}
          >
            {t('draw')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {create.isError && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}
        <Field label={t('periodEnd')} hint={t('periodEndHint')} type="date" required value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
      </div>
    </Dialog>
  );
}
