'use client';

import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CONSUMPTION_PERIOD_MAX_DAYS, Permission, siteToday, type IMaterialConsumption, type IWorksiteTask } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { Alert, Badge, EmptyState, Field, Select, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { formatDate } from '@/shared/lib/format';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { useConsumptions } from '../api/consumptions.queries';
import { correctable, lastWeek, lowestTasks, materialName, periodRefusal, totals } from '../model/consumptions';
import { ConsumptionActions } from './consumption-actions';

/** A name inside a sentence: isolated, so a Latin name keeps its place in an Arabic one. */
const isolate = (name: string) => `\u2068${name}\u2069`;

/** A quantity and its unit, one piece read left to right in either language: « 12,5 m³ ». */
function useQuantity() {
  const locale = useLocale() as Locale;
  // Agreed with its number: « 1 sac », « 6 sacs ».
  const tUnits = useTranslations('materials.unitsCounted');
  const number = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 });
  return (quantity: number, unit: string) => `\u2066${number.format(quantity)}\u00a0${tUnits(unit, { count: quantity })}\u2069`;
}

function Line({ line, taskLabel, actions }: { line: IMaterialConsumption; taskLabel: string | undefined; actions?: ReactNode }) {
  const t = useTranslations('consumptions');
  const locale = useLocale() as Locale;
  const quantity = useQuantity();
  const out = line.cancelledAt !== null;
  return (
    <TRow>
      <TD className="whitespace-nowrap">{formatDate(line.usedOn, locale)}</TD>
      <TD>{taskLabel ?? '—'}</TD>
      <TD className={out ? 'text-fg-muted line-through' : undefined}>{materialName(line, locale)}</TD>
      <TD className={out ? 'text-end tabular-nums text-fg-muted line-through' : 'text-end tabular-nums'}>{quantity(line.quantity, line.unit)}</TD>
      <TD>
        <span className="flex flex-wrap items-center gap-2">
          <span>{line.recordedByLabel}</span>
          {out && (
            <Badge tone="neutral">
              {line.cancelledByLabel
                ? t(line.replacedById ? 'replacedBy' : 'cancelledBy', { name: isolate(line.cancelledByLabel), date: formatDate(line.cancelledAt, locale) })
                : // Who is not known (an account gone): when, alone — never an empty name.
                  t(line.replacedById ? 'replacedOn' : 'cancelledOn', { date: formatDate(line.cancelledAt, locale) })}
            </Badge>
          )}
        </span>
      </TD>
      {actions !== undefined && <TD>{actions}</TD>}
    </TRow>
  );
}

/**
 * What the site used of its materials (docs/25), read under `worksite:read`:
 * a period of 31 days at most, one task or all of them, the most recent first.
 * A line cancelled or replaced stays listed, struck through, and leaves the
 * totals. Never a price, whatever the reader's rights.
 */
export function WorksiteConsumptions({ worksiteId, tasks }: { worksiteId: string; tasks: readonly IWorksiteTask[] }) {
  const t = useTranslations('consumptions');
  const locale = useLocale() as Locale;
  const quantity = useQuantity();
  const today = siteToday(new Date());
  const [period, setPeriod] = useState(() => lastWeek(today));
  const [taskId, setTaskId] = useState('');
  const refusal = period.from && period.to ? periodRefusal(period.from, period.to, today) : 'order';
  const query = { from: period.from, to: period.to, ...(taskId ? { taskId } : {}) };
  const read = useConsumptions(worksiteId, query, refusal === null);
  const lowest = lowestTasks(tasks);
  const named = new Map(lowest.map((task) => [task.id, task.label]));
  const lines = read.data ?? [];
  const summed = totals(lines, locale);
  // Cancelling or correcting: consumption:record on this worksite. Without it, no column, no button.
  const records = usePermission(Permission.CONSUMPTION_RECORD, worksiteId);

  return (
    <section className="flex flex-col gap-stack" aria-labelledby="consumptions-title">
      <h3 id="consumptions-title" className="font-semibold">
        {t('title')}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('from')} type="date" max={period.to || today} value={period.from} onChange={(event) => setPeriod({ ...period, from: event.target.value })} />
        <Field label={t('to')} type="date" min={period.from} max={today} value={period.to} onChange={(event) => setPeriod({ ...period, to: event.target.value })} />
        <Select
          label={t('task')}
          value={taskId}
          onChange={(event) => setTaskId(event.target.value)}
          options={[{ value: '', label: t('allTasks') }, ...lowest.map((task) => ({ value: task.id, label: task.label }))]}
        />
      </div>
      {refusal !== null ? (
        <Alert tone="info">{t(`period.${refusal}`, { max: CONSUMPTION_PERIOD_MAX_DAYS })}</Alert>
      ) : read.isPending ? (
        <Skeleton className="h-32" />
      ) : read.isError ? (
        <Alert tone="danger">{t('loadError')}</Alert>
      ) : lines.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      ) : (
        <>
          {/* Every line cancelled: nothing to sum, no heading over an empty list. */}
          {summed.length > 0 && (
            <section className="flex flex-col gap-1" aria-labelledby="consumptions-totals">
              <h4 id="consumptions-totals" className="text-sm font-medium">
                {t('totals')}
              </h4>
              <ul className="flex flex-wrap gap-2 text-sm">
                {summed.map((total) => (
                  <li key={`${total.materialId}:${total.unit}`} className="rounded-control bg-surface-muted px-2 py-1">
                    {t('totalLine', { name: isolate(total.name), quantity: quantity(total.quantity, total.unit) })}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Table>
            <THead>
              <tr>
                <TH>{t('usedOn')}</TH>
                <TH>{t('task')}</TH>
                <TH>{t('material')}</TH>
                <TH className="text-end">{t('quantity')}</TH>
                <TH>{t('recordedBy')}</TH>
                {records && <TH>{t('actions')}</TH>}
              </tr>
            </THead>
            <tbody>
              {lines.map((line) => (
                <Line
                  key={line.id}
                  line={line}
                  taskLabel={named.get(line.taskId)}
                  actions={
                    !records ? undefined : correctable(line, today) ? (
                      <ConsumptionActions worksiteId={worksiteId} line={line} name={isolate(materialName(line, locale))} tasks={lowest} today={today} />
                    ) : null
                  }
                />
              ))}
            </tbody>
          </Table>
        </>
      )}
    </section>
  );
}
