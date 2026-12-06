'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Alert, Badge, ButtonLink, Card, CardBody, Skeleton } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useCostSummary, useProgressSummary } from '../api/cost.queries';
import { COST_POSTS, type AmountAlert, type IWorksiteCostSummary, type QuantityAlert } from '../model/contract';
import { byGravity, GAP_LINKS, quantitiesByGravity, spentShare } from '../model/cost-view';

/**
 * A worksite's dashboard (docs/20, screen 1). What is physical — progress,
 * dates, delays, controls, quantities — for whoever reads the worksite; what
 * is money, only for one with `budget:read` there: that part is not mounted
 * otherwise, so its read is never even asked.
 */
export function WorksiteCostDashboard({ worksiteId, seesMoney }: { worksiteId: string; seesMoney: boolean }) {
  return (
    <div className="flex flex-col gap-section">
      <ProgressPanel worksiteId={worksiteId} />
      {seesMoney && <MoneyPanel worksiteId={worksiteId} />}
    </div>
  );
}

function ProgressPanel({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('costDashboard');
  const locale = useLocale() as Locale;
  const summary = useProgressSummary(worksiteId);
  if (summary.isPending) {
    return <Skeleton className="h-24" />;
  }
  if (summary.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const { progress, plannedEndDate, forecastEndDate, fragile, alerts } = summary.data;
  const late = forecastEndDate !== null && plannedEndDate !== null && forecastEndDate > plannedEndDate;
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <h3 className="font-semibold">{t('progressTitle')}</h3>
        <p className="text-sm">
          {t('progress', { progress })} · {t('plannedEnd', { date: formatDate(plannedEndDate, locale) })} ·{' '}
          <span className={late ? 'font-semibold text-danger' : undefined}>{t('forecastEnd', { date: formatDate(forecastEndDate, locale) })}</span>{' '}
          {fragile && <Badge tone="signal">{t('fragile')}</Badge>}
        </p>
        {alerts.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {quantitiesByGravity(alerts).map((alert, index) => (
              <li key={index}>
                <QuantityAlertLine alert={alert} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function QuantityAlertLine({ alert }: { alert: QuantityAlert }) {
  const t = useTranslations('costDashboard');
  const locale = useLocale() as Locale;
  switch (alert.kind) {
    case 'late':
      return (
        <span>
          <Badge tone="danger">{t('alerts.late')}</Badge> {alert.taskLabel ?? t('worksite')} — {t('lateDetail', { date: formatDate(alert.plannedEnd, locale) })}
        </span>
      );
    case 'controlMissing':
      return (
        <span>
          <Badge tone="signal">{t('alerts.controlMissing')}</Badge> {alert.taskLabel}
        </span>
      );
    case 'overconsumption':
      // In quantity only: whoever reads it, no amount is said.
      return (
        <span>
          <Badge tone="signal">{t('alerts.overconsumption')}</Badge>{' '}
          {t('overconsumptionDetail', { material: alert.materialLabel, received: alert.received, needed: alert.needed, unit: alert.unit })}
        </span>
      );
  }
}

function MoneyPanel({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('costDashboard');
  const locale = useLocale() as Locale;
  const summary = useCostSummary(worksiteId);
  if (summary.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (summary.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const costs = summary.data;
  const money = (value: number | null) => formatAmount(value, locale);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Figure label={t('total')} actual={money(costs.actualCost)} budget={costs.budget === null ? null : money(costs.budget)} share={spentShare(costs.actualCost, costs.budget)} />
        {COST_POSTS.map((post) => (
          <Figure
            key={post}
            label={t(`posts.${post}`)}
            actual={money(costs.posts[post].actual)}
            budget={costs.posts[post].budget === null ? null : money(costs.posts[post].budget)}
            share={spentShare(costs.posts[post].actual, costs.posts[post].budget)}
          />
        ))}
      </div>
      <Card>
        <CardBody className="flex flex-col gap-2 text-sm">
          <p>{t('committed', { materials: money(costs.committed.materials), equipment: money(costs.committed.equipment) })}</p>
          {costs.forecastCost !== null && <p>{t('forecastCost', { amount: money(costs.forecastCost) })}</p>}
          {costs.marginToDate !== null && <p>{t('marginToDate', { amount: money(costs.marginToDate) })}</p>}
          {costs.expectedMargin !== null && <p>{t('expectedMargin', { amount: money(costs.expectedMargin) })}</p>}
        </CardBody>
      </Card>
      {costs.alerts.length > 0 && (
        <Card>
          <CardBody>
            <ul className="flex flex-col gap-1 text-sm">
              {byGravity(costs.alerts).map((alert, index) => (
                <li key={index}>
                  <AmountAlertLine alert={alert} />
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
      <Gaps gaps={costs.gaps} />
    </>
  );
}

function Figure({ label, actual, budget, share }: { label: string; actual: string; budget: string | null; share: number | null }) {
  const t = useTranslations('costDashboard');
  return (
    <Card>
      <CardBody className="flex flex-col gap-1">
        <span className="text-sm text-fg-muted">{label}</span>
        <span className="text-lg font-semibold tabular-nums">{actual}</span>
        <span className="text-xs text-fg-muted">
          {budget === null ? t('noBudget') : t('ofBudget', { budget, share: share ?? 0 })}
        </span>
      </CardBody>
    </Card>
  );
}

function AmountAlertLine({ alert }: { alert: AmountAlert }) {
  const t = useTranslations('costDashboard');
  const locale = useLocale() as Locale;
  const where = alert.scope === 'worksite' ? t('worksite') : alert.scope === 'post' && alert.post ? t(`posts.${alert.post}`) : (alert.taskLabel ?? t('worksite'));
  return (
    <span>
      <Badge tone={alert.kind === 'nearOverrun' ? 'signal' : 'danger'}>{t(`alerts.${alert.kind}`)}</Badge> {where} —{' '}
      {t('alertDetail', { actual: formatAmount(alert.actual, locale), budget: formatAmount(alert.budget, locale) })}
    </span>
  );
}

function Gaps({ gaps }: { gaps: IWorksiteCostSummary['gaps'] }) {
  const t = useTranslations('costDashboard');
  const shown = (Object.keys(GAP_LINKS) as (keyof typeof GAP_LINKS)[]).filter((gap) => gaps[gap] > 0);
  if (shown.length === 0) {
    return null;
  }
  return (
    <Card>
      <CardBody className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('gapsTitle')}</h3>
        <ul className="flex flex-col gap-1 text-sm">
          {shown.map((gap) => (
            <li key={gap} className="flex flex-wrap items-center gap-2">
              <span>{t(`gaps.${gap}`, { count: gaps[gap] })}</span>
              <ButtonLink href={GAP_LINKS[gap]} variant="ghost" size="sm">
                {t('complete')}
              </ButtonLink>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
