'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, WORKSITE_CONTRACT_LIMITS as LIMITS, type IWorksiteContract, type WorksiteContractFactField } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, Card, CardBody, CardHeader, CardTitle, Dialog, EmptyState, Field, Select, Skeleton } from '@/shared/ui';
import { EditIcon } from '@/shared/lib/icons';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { usePutWorksiteContract, useWorksiteContract } from '../api/contract.queries';
import { formatQuantity } from '../model/contract-display';
import { factsOf, formOf, type MarketSheetForm } from '../model/market-sheet';
import { MarketAmounts } from './market-amounts';

/**
 * The worksite's market sheet (docs/28, screen 1): the clauses of the contract
 * it was won with — its facts, under `contract:read`. The amounts are a read
 * apart, under `budget:read`, not on this card yet. Every text is the user's
 * own, shown as plain text.
 */
export function MarketSheet({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('contract.sheet');
  const sheet = useWorksiteContract(worksiteId);
  const canManage = usePermission(Permission.CONTRACT_MANAGE, worksiteId);
  const [editing, setEditing] = useState(false);
  // Said once the dialog is closed: the sheet changed meanwhile, read again.
  const [changed, setChanged] = useState(false);

  if (sheet.isPending) {
    return <Skeleton className="h-32" />;
  }
  if (sheet.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const edit = canManage && (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => {
        setChanged(false);
        setEditing(true);
      }}
    >
      <EditIcon className="size-4" aria-hidden />
      {sheet.data ? t('edit') : t('create')}
    </Button>
  );
  return (
    <>
      {changed && <Alert tone="signal">{t('changedMeanwhile')}</Alert>}
      {sheet.data ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('title')}</CardTitle>
            {edit}
          </CardHeader>
          <CardBody>
            <Facts sheet={sheet.data} />
          </CardBody>
        </Card>
      ) : null}
      {sheet.data ? (
        <MarketAmounts worksiteId={worksiteId} sheet={sheet.data} />
      ) : (
        <EmptyState title={t('none')} description={t('noneHint')} action={edit || undefined} />
      )}
      {editing && (
        <SheetDialog
          worksiteId={worksiteId}
          sheet={sheet.data}
          onClose={() => setEditing(false)}
          onStale={() => {
            setEditing(false);
            setChanged(true);
          }}
        />
      )}
    </>
  );
}

/** The facts, as a list of what is known: a fact not given says so. */
function Facts({ sheet }: { sheet: IWorksiteContract }) {
  const t = useTranslations('contract.sheet');
  const locale = useLocale() as Locale;
  const none = t('notGiven');
  const percent = (permille: number | null) => (permille === null ? none : t('percent', { value: formatQuantity(permille / 10, locale) }));
  const rows: [string, string][] = [
    [t('tenderNumber'), sheet.tenderNumber ?? none],
    [t('lot'), sheet.lot ?? none],
    [t('durationDays'), sheet.durationDays === null ? none : t('days', { count: sheet.durationDays })],
    [t('orderToStartDate'), sheet.orderToStartDate === null ? t('noOrder') : formatDate(sheet.orderToStartDate, locale)],
    [t('contractualEndDate'), sheet.contractualEndDate === null ? none : formatDate(sheet.contractualEndDate, locale)],
    [t('vat'), percent(sheet.vatPermille)],
    [t('retention'), percent(sheet.retentionPermille)],
    [t('performanceBond'), percent(sheet.performanceBondPermille)],
    [t('penaltyPerDay'), sheet.penaltyPerDayDivisor === null ? none : t('perDay', { divisor: formatQuantity(sheet.penaltyPerDayDivisor, locale) })],
    [t('penaltyCap'), percent(sheet.penaltyCapPermille)],
    [t('warrantyMonths'), sheet.warrantyMonths === null ? none : t('months', { count: sheet.warrantyMonths })],
    [t('priceRevision'), sheet.priceRevision === null ? none : t(sheet.priceRevision ? 'revisable' : 'firm')],
  ];
  return (
    <div className="flex flex-col gap-3">
      <p dir="auto" className="font-medium">
        {sheet.label}
      </p>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows.map(([term, value]) => (
          <div key={term} className="flex flex-wrap justify-between gap-2 border-b border-border pb-1">
            <dt className="text-fg-muted">{term}</dt>
            <dd dir="auto">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Every fact, each time: an emptied field clears it. Created without
 * `expectedUpdatedAt`; changed with the facts' date as read — changed since by
 * someone else, refused rather than written over theirs.
 */
function SheetDialog({ worksiteId, sheet: opened, onClose, onStale }: { worksiteId: string; sheet: IWorksiteContract | null; onClose: () => void; onStale: () => void }) {
  // The copy the form was opened on, held: a refetch meanwhile (the focus back)
  // never sends a fresher date with these older values — theirs would be written over.
  const [sheet] = useState(opened);
  const t = useTranslations('contract.sheet');
  const save = usePutWorksiteContract(worksiteId);
  const [form, setForm] = useState<MarketSheetForm>(() => formOf(sheet));
  const [shown, setShown] = useState(false);
  const read = factsOf(form);
  const wrong = new Set<WorksiteContractFactField>('wrong' in read ? read.wrong : []);
  // The API's own refusal of a field, by its name.
  const apiFields = save.error instanceof ApiError ? (save.error.fields ?? []) : [];
  const refusedField = new Set(apiFields.map((field) => field.field));
  const error = (field: WorksiteContractFactField, message: string) => ((shown && wrong.has(field)) || refusedField.has(field) ? message : undefined);
  const set = (key: keyof MarketSheetForm) => (event: { target: { value: string } }) => {
    setForm((before) => ({ ...before, [key]: event.target.value }));
    // A refusal answered a form as sent: once it is typed in again, it no longer stands.
    if (save.isError) {
      save.reset();
    }
  };

  const submit = () => {
    setShown(true);
    if (!('facts' in read)) {
      return;
    }
    save.mutate(sheet ? { ...read.facts, expectedUpdatedAt: sheet.updatedAt } : read.facts, {
      onSuccess: onClose,
      onError: (failure) => {
        if (failure instanceof ApiError && failure.fields?.some((field) => field.code === 'form.errors.stale')) {
          onStale();
        }
      },
    });
  };
  const completed = apiFields.some((field) => field.code === 'form.errors.worksiteCompleted');
  const percentHint = t('percentHint');

  return (
    <Dialog
      open
      size="md"
      title={sheet ? t('editTitle') : t('createTitle')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {t('save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {save.isError && !refusedField.size && <Alert tone="danger">{t('saveError')}</Alert>}
        {completed && <Alert tone="danger">{t('completed')}</Alert>}
        <Field label={t('label')} required dir="auto" maxLength={LIMITS.label} value={form.label} error={error('label', t('labelRequired'))} onChange={set('label')} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('tenderNumber')} dir="auto" maxLength={LIMITS.tenderNumber} value={form.tenderNumber} error={error('tenderNumber', t('invalid'))} onChange={set('tenderNumber')} />
          <Field label={t('lot')} dir="auto" maxLength={LIMITS.lot} value={form.lot} error={error('lot', t('invalid'))} onChange={set('lot')} />
          <Field
            label={t('durationDays')}
            inputMode="numeric"
            hint={t('durationHint', { max: LIMITS.durationDays })}
            value={form.durationDays}
            error={error('durationDays', t('wholeBetween', { min: LIMITS.durationDaysMin, max: LIMITS.durationDays }))}
            onChange={set('durationDays')}
          />
          <Field label={t('orderToStartDate')} type="date" hint={t('orderHint')} value={form.orderToStartDate} error={error('orderToStartDate', t('invalidDay'))} onChange={set('orderToStartDate')} />
        </div>
        <p className="text-xs text-fg-muted">{t('ratesHint')}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('vat')} inputMode="decimal" hint={percentHint} value={form.vatPercent} error={error('vatPermille', t('invalidPercent'))} onChange={set('vatPercent')} />
          <Field label={t('retention')} inputMode="decimal" hint={percentHint} value={form.retentionPercent} error={error('retentionPermille', t('invalidPercent'))} onChange={set('retentionPercent')} />
          <Field
            label={t('performanceBond')}
            inputMode="decimal"
            hint={percentHint}
            value={form.performanceBondPercent}
            error={error('performanceBondPermille', t('invalidPercent'))}
            onChange={set('performanceBondPercent')}
          />
          <Field
            label={t('penaltyDivisor')}
            inputMode="numeric"
            hint={t('penaltyDivisorHint')}
            value={form.penaltyPerDayDivisor}
            error={error('penaltyPerDayDivisor', t('wholeBetween', { min: LIMITS.penaltyPerDayDivisorMin, max: LIMITS.penaltyPerDayDivisor }))}
            onChange={set('penaltyPerDayDivisor')}
          />
          <Field label={t('penaltyCap')} inputMode="decimal" hint={percentHint} value={form.penaltyCapPercent} error={error('penaltyCapPermille', t('invalidPercent'))} onChange={set('penaltyCapPercent')} />
          <Field
            label={t('warrantyMonths')}
            inputMode="numeric"
            value={form.warrantyMonths}
            error={error('warrantyMonths', t('wholeBetween', { min: LIMITS.warrantyMonthsMin, max: LIMITS.warrantyMonths }))}
            onChange={set('warrantyMonths')}
          />
          <Select
            label={t('priceRevision')}
            value={form.priceRevision}
            options={[
              { value: '', label: t('notGiven') },
              { value: 'revisable', label: t('revisable') },
              { value: 'firm', label: t('firm') },
            ]}
            onChange={set('priceRevision')}
          />
        </div>
      </div>
    </Dialog>
  );
}
