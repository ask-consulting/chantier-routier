'use client';

import { useLocale, useTranslations } from 'next-intl';
import { PayBasis, Permission, type IWorker } from '@chantia/shared';
import { Badge, Card, CardBody, TD, TH, THead, TRow, Table } from '@/shared/ui';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { usePayrollRates, type PayrollRate } from '@/shared/api/payroll-rates';
import { currentPayOf } from '../model/worker-pay';
import { workerStatusTone } from '../model/worker-display';
import { WorkerActions } from './worker-actions';

/**
 * The rows, in two shapes — same split as `InvitationList`, and the same
 * reason: a table on a 390px screen either scrolls the actions off-screen or
 * squeezes every cell to two words.
 */
export function WorkerList({
  workers,
  onEdit,
}: {
  workers: IWorker[];
  onEdit: (worker: IWorker) => void;
}) {
  // The rates are pay (docs/21): read from the pay, by one who reads it — none asked otherwise.
  const seesRates = usePermission(Permission.PAYROLL_READ);
  const rates = usePayrollRates(seesRates).data;
  return (
    <>
      <div className="md:hidden">
        <WorkerCards workers={workers} onEdit={onEdit} rates={seesRates ? (rates ?? []) : null} />
      </div>
      <div className="hidden md:block">
        <WorkerTable workers={workers} onEdit={onEdit} rates={seesRates ? (rates ?? []) : null} />
      </div>
    </>
  );
}

/** A worker's rate where it shows: a figure, « to set », or nothing while it is not read. */
function Rate({ rates, workerId, locale, format }: { rates: readonly PayrollRate[]; workerId: string; locale: Locale; format: 'cell' | 'line' }) {
  const t = useTranslations('workers');
  // By its way of paying: an hour, a day or a month — an API that does not say it gives the hour.
  const pay = currentPayOf(rates, workerId);
  if (pay === null) {
    return <Badge tone="signal">{t('rateToSet')}</Badge>;
  }
  if (pay === undefined) {
    return null;
  }
  const amount = formatAmount(pay.rate, locale, 3);
  // The column says « per hour » in its head: another way says its own.
  if (format === 'cell' && pay.payBasis === PayBasis.HOUR) {
    return <>{amount}</>;
  }
  return format === 'cell' ? <>{t(`rateValue.${pay.payBasis}`, { amount })}</> : <p className="text-xs text-fg-muted">{t(`rateValue.${pay.payBasis}`, { amount })}</p>;
}

function WorkerTable({
  workers,
  onEdit,
  rates,
}: {
  workers: IWorker[];
  onEdit: (worker: IWorker) => void;
  /** Null: the rates are not the reader's to see — no column at all. */
  rates: readonly PayrollRate[] | null;
}) {
  const t = useTranslations('workers');
  const locale = useLocale() as Locale;

  return (
    <Table>
      <THead>
        <tr>
          <TH>{t('name')}</TH>
          <TH>{t('qualification')}</TH>
          {rates !== null && <TH numeric>{t('hourlyRate')}</TH>}
          <TH>{t('status')}</TH>
          {/* The header of an actions column says nothing useful out loud, and
            * an empty `<th>` is announced as "blank". */}
          <TH>
            <span className="sr-only">{t('actions')}</span>
          </TH>
        </tr>
      </THead>
      <tbody>
        {workers.map((worker) => (
          <TRow key={worker.id}>
            <TD className="font-medium">{worker.name}</TD>
            <TD className="text-fg-muted">{worker.qualification ?? '—'}</TD>
            {rates !== null && (
              <TD numeric>
                <Rate rates={rates} workerId={worker.id} locale={locale} format="cell" />
              </TD>
            )}
            <TD>
              <Badge tone={workerStatusTone(worker.active)} dot>
                {t(worker.active ? 'active' : 'inactive')}
              </Badge>
            </TD>
            <TD>
              <WorkerActions worker={worker} onEdit={() => onEdit(worker)} />
            </TD>
          </TRow>
        ))}
      </tbody>
    </Table>
  );
}

function WorkerCards({
  workers,
  onEdit,
  rates,
}: {
  workers: IWorker[];
  onEdit: (worker: IWorker) => void;
  rates: readonly PayrollRate[] | null;
}) {
  const t = useTranslations('workers');
  const locale = useLocale() as Locale;

  return (
    <ul className="flex flex-col gap-2">
      {workers.map((worker) => (
        <li key={worker.id}>
          <Card>
            <CardBody className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{worker.name}</p>
                  <p className="truncate text-sm text-fg-muted">
                    {worker.qualification ?? t('noQualification')}
                  </p>
                </div>
                <Badge tone={workerStatusTone(worker.active)} dot>
                  {t(worker.active ? 'active' : 'inactive')}
                </Badge>
              </div>

              {/* Only for whoever reads the pay: nothing said otherwise. */}
              {rates !== null && <Rate rates={rates} workerId={worker.id} locale={locale} format="line" />}

              <WorkerActions worker={worker} onEdit={() => onEdit(worker)} compact />
            </CardBody>
          </Card>
        </li>
      ))}
    </ul>
  );
}
