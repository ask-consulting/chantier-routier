'use client';

import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  FigureAlertKind,
  Permission,
  spentShare,
  type IFigureAlert,
  type IFinanceAlert,
  type IWorksiteFigures,
  type IWorksiteFinances,
} from '@chantia/shared';
import { Alert, Badge, ButtonLink, Card, CardBody, Skeleton } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { usePermission } from '@/features/auth';
import { useFigures, useFinances } from '../api/cost.queries';
import { byGravity, figuresByGravity, FIGURE_GAP_LINKS, FINANCE_GAP_LINKS, materialName } from '../model/cost-view';

/**
 * A worksite's dashboard (docs/20, screen 1). The figures — progress, dates,
 * delays, controls, quantities, what was not entered — for whoever reads the
 * worksite; the money, only for one with `budget:read` there: that part is
 * not mounted otherwise, so its read is never even asked. The right is read
 * here, on this worksite — never handed in by whoever mounts the screen.
 * `latePenalty`: what the forecast end means for the market (docs/28), drawn
 * by another feature under it — it reads its own rights.
 */
export function WorksiteCostDashboard({
  worksiteId,
  latePenalty,
}: {
  worksiteId: string;
  latePenalty?: (forecastEnd: string | null) => ReactNode;
}) {
  const seesMoney = usePermission(Permission.BUDGET_READ, worksiteId);
  return (
    <div className="flex flex-col gap-section">
      <FiguresPanel worksiteId={worksiteId} latePenalty={latePenalty} />
      {seesMoney && <MoneyPanel worksiteId={worksiteId} />}
    </div>
  );
}

function FiguresPanel({ worksiteId, latePenalty }: { worksiteId: string; latePenalty?: (forecastEnd: string | null) => ReactNode }) {
  const t = useTranslations('costDashboard');
  const locale = useLocale() as Locale;
  const figures = useFigures(worksiteId);
  if (figures.isPending) {
    return <Skeleton className="h-24" />;
  }
  if (figures.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const { plan, materials, gaps } = figures.data;
  // Each block comes with its right: one absent, its alerts are too.
  const alerts = figuresByGravity([...(plan?.alerts ?? []), ...(materials?.alerts ?? [])]);
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <h3 className="font-semibold">{t('progressTitle')}</h3>
        {plan && (
          <p className="text-sm">
            {t('progress', { progress: plan.progress })} · {t('plannedEnd', { date: formatDate(plan.plannedEnd, locale) })} ·{' '}
            <span className={plan.forecastEnd && plan.plannedEnd && plan.forecastEnd > plan.plannedEnd ? 'font-semibold text-danger' : undefined}>
              {t('forecastEnd', { date: formatDate(plan.forecastEnd, locale) })}
            </span>{' '}
            {plan.fragile && <Badge tone="signal">{t('fragile')}</Badge>}
          </p>
        )}
        {plan && latePenalty?.(plan.forecastEnd)}
        {alerts.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {alerts.map((alert, index) => (
              <li key={index}>
                <FigureAlertLine alert={alert} figures={figures.data} />
              </li>
            ))}
          </ul>
        )}
        {gaps && <Gaps gaps={gaps} links={FIGURE_GAP_LINKS} />}
      </CardBody>
    </Card>
  );
}

function FigureAlertLine({ alert, figures }: { alert: IFigureAlert; figures: IWorksiteFigures }) {
  const t = useTranslations('costDashboard');
  // Each quantity with its unit agreed: « 6 sacs », « 1 sac ».
  const units = useTranslations('materials.unitsCounted');
  const locale = useLocale();
  // The alert names what it is about; the plan is only a fallback.
  const where = alert.label ?? figures.plan?.tasks.find((one) => one.taskId === alert.taskId)?.label ?? (alert.taskId === null ? t('worksite') : t('aTask'));
  if (alert.kind === FigureAlertKind.OVERCONSUMPTION) {
    const material = figures.materials?.materials.find((one) => one.materialId === alert.materialId);
    // In quantity only: whoever reads it, no amount is said.
    return (
      <span>
        <Badge tone="signal">{t('alerts.overconsumption')}</Badge>{' '}
        {material && material.comparable && material.needed !== null
          ? t('overconsumptionDetail', { material: materialName(material, locale), received: material.received, needed: material.needed, receivedUnit: units(material.unit, { count: material.received }), neededUnit: units(material.neededUnit ?? material.unit, { count: material.needed }) })
          : material
            ? materialName(material, locale)
            : t('aMaterial')}
      </span>
    );
  }
  return (
    <span>
      <Badge tone={alert.kind === FigureAlertKind.LATE || alert.kind === FigureAlertKind.CONTROL_REFUSED ? 'danger' : 'signal'}>{t(`alerts.${alert.kind}`)}</Badge> {where}
    </span>
  );
}

function MoneyPanel({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('costDashboard');
  const locale = useLocale() as Locale;
  const finances = useFinances(worksiteId);
  if (finances.isPending) {
    return <Skeleton className="h-40" />;
  }
  // Refused: the right was taken back since the page was opened — the money is not shown, nor said to fail.
  if (finances.error instanceof ApiError && finances.error.status === 403) {
    return null;
  }
  if (finances.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const costs = finances.data;
  const money = (value: number | null) => formatAmount(value, locale);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Figure label={t('total')} actual={money(costs.costToDate)} budget={costs.budget === null ? null : money(costs.budget)} share={spentShare(costs.costToDate, costs.budget)} />
        {costs.posts.map((post) => (
          <Figure
            key={post.post}
            label={t(`posts.${post.post}`)}
            actual={money(post.costToDate)}
            budget={post.budget === null ? null : money(post.budget)}
            share={spentShare(post.costToDate, post.budget)}
          />
        ))}
      </div>
      <Card>
        <CardBody className="flex flex-col gap-2 text-sm">
          <p>{t('committed', { amount: money(costs.committed) })}</p>
          {costs.forecastCost !== null && (
            <p>
              {t('forecastCost', { amount: money(costs.forecastCost) })} {costs.fragile && <Badge tone="signal">{t('fragile')}</Badge>}
            </p>
          )}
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
                  <FinanceAlertLine alert={alert} />
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
      <MoneyGaps finances={costs} />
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
        <span className="text-xs text-fg-muted">{budget === null ? t('noBudget') : t('ofBudget', { budget, share: share ?? 0 })}</span>
      </CardBody>
    </Card>
  );
}

function FinanceAlertLine({ alert }: { alert: IFinanceAlert }) {
  const t = useTranslations('costDashboard');
  const where = alert.taskId !== null ? (alert.label ?? t('aTask')) : alert.post !== null ? t(`posts.${alert.post}`) : t('worksite');
  return (
    <span>
      <Badge tone={alert.kind === 'overrunWarning' ? 'signal' : 'danger'}>{t(`alerts.${alert.kind}`)}</Badge> {where}
    </span>
  );
}

function Gaps<K extends string>({ gaps, links }: { gaps: Record<K, number>; links: Record<K, string> }) {
  const t = useTranslations('costDashboard');
  const shown = (Object.keys(links) as K[]).filter((gap) => gaps[gap] > 0);
  if (shown.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-sm font-semibold">{t('gapsTitle')}</h4>
      <ul className="flex flex-col gap-1 text-sm">
        {shown.map((gap) => (
          <li key={gap} className="flex flex-wrap items-center gap-2">
            <span>{t(`gaps.${gap}` as 'gaps.unratedDays', { count: gaps[gap] })}</span>
            <ButtonLink href={links[gap]} variant="ghost" size="sm">
              {t('complete')}
            </ButtonLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Only the gaps that leave an amount short: the others are with the figures. */
function MoneyGaps({ finances }: { finances: IWorksiteFinances }) {
  const gaps: Pick<IWorksiteFinances['gaps'], keyof typeof FINANCE_GAP_LINKS> = finances.gaps;
  if (gaps.unratedDays === 0 && gaps.unpricedAssignments === 0) {
    return null;
  }
  return (
    <Card>
      <CardBody>
        <Gaps gaps={gaps} links={FINANCE_GAP_LINKS} />
      </CardBody>
    </Card>
  );
}
