'use client';

import { useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, type ISubcontract, type IWorksiteTask } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { CreateIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Badge, Button, Card, CardBody, EmptyState, Skeleton } from '@/shared/ui';
import { useStatements, useSubcontracts } from '../api/subcontract.queries';
import { leafLines, planningProgress, progressGap, toCommit, type LeafLine } from '../model/subcontract-form';
import { AmendmentDialog } from './amendment-dialog';
import { ContractDrawer } from './contract-drawer';
import { DeleteContract } from './delete-contract';
import { StatementDialog } from './statement-dialog';
import { SubcontractDetail } from './subcontract-detail';

/**
 * The worksite's subcontracts (docs/35): what was handed to whom, how far it
 * is stated, and — only with `budget:read` here — what that is worth, paid
 * and due. The money is whatever the API sent: it builds the answer from a
 * list of allowed fields, so a foreman reads the percents and never a sum,
 * nor its sign (« paid ahead »), nor an amendment.
 */
export function Subcontracts({ worksiteId, tasks }: { worksiteId: string; tasks: readonly IWorksiteTask[] }) {
  const t = useTranslations('subcontracts');
  const list = useSubcontracts(worksiteId);
  const leaves = useMemo(() => leafLines(tasks), [tasks]);
  const [creating, setCreating] = useState(false);
  // On this worksite, not anywhere: a profile may order on one site and only read on another.
  const canOrder = usePermission(Permission.PURCHASE_ORDER, worksiteId);

  const create = canOrder && (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <CreateIcon className="size-4 shrink-0" aria-hidden />
      {t('create')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-section">
      <div className="flex justify-end">{create}</div>
      {creating && <ContractDrawer worksiteId={worksiteId} leaves={leaves} onClose={() => setCreating(false)} />}

      {list.isPending && <Skeleton className="h-24" />}
      {list.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {list.data?.length === 0 && <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} action={create} />}

      <ul className="flex flex-col gap-2">
        {list.data?.map((subcontract) => (
          <li key={subcontract.id}>
            <SubcontractCard subcontract={subcontract} worksiteId={worksiteId} leaves={leaves} canOrder={canOrder} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function SubcontractCard({ subcontract, worksiteId, leaves, canOrder }: { subcontract: ISubcontract; worksiteId: string; leaves: readonly LeafLine[]; canOrder: boolean }) {
  const t = useTranslations('subcontracts');
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const [acting, setActing] = useState<'statement' | 'amendment' | null>(null);
  // Read when opened, or to state: the statement is based on the newest one read.
  const statements = useStatements(subcontract.id, open || acting === 'statement');
  const last = subcontract.lastStatement;
  const planning = planningProgress(subcontract.taskIds, leaves);
  const seesMoney = subcontract.amount !== undefined;
  const money = (value: number | undefined) => formatAmount(value, locale);
  const detailId = `subcontract-${subcontract.id}`;
  const basedOn = statements.data ? (statements.data[0]?.id ?? null) : undefined;

  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <header className="flex flex-col">
          <h2 className="font-semibold">
            <bdi>{subcontract.label}</bdi>
          </h2>
          <p className="text-sm text-fg-muted">
            <bdi>{subcontract.supplierName}</bdi>
          </p>
        </header>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {last ? (
            <span>
              {t('stated', { percent: last.percent, date: formatDate(last.on, locale) })}
              {' · '}
              {last.byLabel === null ? t('deletedAccount') : <bdi>{last.byLabel}</bdi>}
            </span>
          ) : (
            <span className="text-fg-muted">{t('noStatement')}</span>
          )}
          {planning !== null && <span className="text-fg-muted">{t('planning', { percent: planning })}</span>}
          {last && planning !== null && progressGap(last.percent, planning) && (
            <Badge tone="signal">{t('gap', { stated: last.percent, planning })}</Badge>
          )}
          {seesMoney && subcontract.due !== undefined && subcontract.due < 0 && <Badge tone="danger">{t('overpaid')}</Badge>}
        </div>

        {seesMoney && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            <MoneyRow label={t('amount')} value={money(subcontract.amount)} />
            <MoneyRow label={t('certified')} value={money(subcontract.certified)} />
            <MoneyRow label={t('retentionAmount')} value={money(subcontract.retention)} />
            <MoneyRow label={t('paid')} value={money(subcontract.paid)} />
            {subcontract.due !== undefined && subcontract.due < 0 ? (
              <MoneyRow label={t('paidAhead')} value={money(-subcontract.due)} />
            ) : (
              <MoneyRow label={t('due')} value={money(subcontract.due)} />
            )}
            <MoneyRow label={t('toCommit')} value={money(toCommit(subcontract))} />
          </dl>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((current) => !current)}>
            {open ? t('hideDetail') : t('showDetail')}
          </Button>
          {canOrder && (
            <Button variant="secondary" loading={acting === 'statement' && statements.isPending} onClick={() => setActing('statement')}>
              {t('state')}
            </Button>
          )}
          {canOrder && seesMoney && (
            <Button variant="secondary" onClick={() => setActing('amendment')}>
              {t('amend')}
            </Button>
          )}
          {/* Nothing stated nor paid, as far as is shown; an amendment or a payment this account does not see is the API's to refuse. */}
          {canOrder && last === null && !subcontract.paid && <DeleteContract subcontract={subcontract} worksiteId={worksiteId} />}
        </div>

        {acting === 'statement' && statements.isError && <Alert tone="danger">{t('loadError')}</Alert>}

        <div id={detailId} hidden={!open}>
          {open && <SubcontractDetail subcontract={subcontract} leaves={leaves} statements={statements} />}
        </div>
      </CardBody>
      {acting === 'statement' && basedOn !== undefined && (
        <StatementDialog subcontract={subcontract} basedOn={basedOn} onClose={() => setActing(null)} />
      )}
      {acting === 'amendment' && <AmendmentDialog subcontract={subcontract} onClose={() => setActing(null)} />}
    </Card>
  );
}

function MoneyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}
