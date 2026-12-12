'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { decimalsOf, parseTypedNumber, Permission, WORKSITE_CONTRACT_ERRORS, WORKSITE_CONTRACT_LIMITS as LIMITS, worksiteContractAmountsOf, type IWorksiteContract, type IWorksiteContractAmounts } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, Card, CardBody, CardHeader, CardTitle, Dialog, Field, Skeleton } from '@/shared/ui';
import { EditIcon } from '@/shared/lib/icons';
import { formatAmount } from '@/shared/lib/format';
import { fromStoredAmount, toStoredAmount } from '@/shared/lib/currency';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { usePutWorksiteContractAmounts, useWorksiteContractAmounts } from '../api/contract.queries';
import { contractKeys } from '../api/contract.api';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';

/**
 * The market's amounts (docs/28), under `budget:read` on the worksite: without
 * it the card is not there at all — never asked for, never a refusal on
 * screen. Only the amount excluding tax is kept; the rest is worked out from
 * it and the sheet's rates, by shared, on the API and in the preview alike.
 */
export function MarketAmounts({ worksiteId, sheet }: { worksiteId: string; sheet: IWorksiteContract }) {
  const seesBudget = usePermission(Permission.BUDGET_READ, worksiteId);
  // budget:read taken away while open: the amounts leave the cache at once, the card with them (as the phone, #708).
  useForgetWhenDenied(contractKeys.amounts(worksiteId), seesBudget);
  if (!seesBudget) {
    return null;
  }
  return <AmountsCard worksiteId={worksiteId} sheet={sheet} />;
}

function AmountsCard({ worksiteId, sheet }: { worksiteId: string; sheet: IWorksiteContract }) {
  const t = useTranslations('contract.sheet.amounts');
  const amounts = useWorksiteContractAmounts(worksiteId, true);
  const canManage = usePermission(Permission.CONTRACT_MANAGE, worksiteId);
  const [editing, setEditing] = useState(false);
  const [changed, setChanged] = useState(false);

  if (amounts.isPending) {
    return <Skeleton className="h-24" />;
  }
  if (amounts.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  // Read before the sheet was: nothing to show until both agree.
  if (amounts.data === null) {
    return null;
  }
  return (
    <>
      {changed && <Alert tone="signal">{t('changedMeanwhile')}</Alert>}
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          {canManage && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setChanged(false);
                setEditing(true);
              }}
            >
              <EditIcon className="size-4" aria-hidden />
              {t('edit')}
            </Button>
          )}
        </CardHeader>
        <CardBody>
          <Figures figures={amounts.data} />
        </CardBody>
      </Card>
      {editing && (
        <AmountDialog
          worksiteId={worksiteId}
          sheet={sheet}
          amounts={amounts.data}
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

type Figured = Pick<IWorksiteContractAmounts, 'amountExclTax' | 'vat' | 'amountInclTax' | 'performanceBond' | 'retention' | 'penaltyPerDay' | 'penaltyCap'>;

/** Each amount in dinars, to the millime; one that cannot be worked out says why in a word. */
function Figures({ figures }: { figures: Figured }) {
  const t = useTranslations('contract.sheet.amounts');
  const locale = useLocale() as Locale;
  const money = (value: number | null) => (value === null ? t('notWorkedOut') : formatAmount(value, locale));
  const rows: [string, number | null][] = [
    [t('exclTax'), figures.amountExclTax],
    [t('vat'), figures.vat],
    [t('inclTax'), figures.amountInclTax],
    [t('performanceBond'), figures.performanceBond],
    [t('retention'), figures.retention],
    [t('penaltyPerDay'), figures.penaltyPerDay],
    [t('penaltyCap'), figures.penaltyCap],
  ];
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {rows.map(([term, value]) => (
        <div key={term} className="flex flex-wrap justify-between gap-2 border-b border-border pb-1">
          <dt className="text-fg-muted">{term}</dt>
          <dd className="tabular-nums">{money(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Dinars as typed: a large amount is often typed with its thousands spaced
 * (« 1 234 567,5 »), or with Arabic digits — read as shared reads a file's
 * numbers. Never below 0, and three decimals at most: a millime never split.
 */
function dinarsTyped(text: string): number | null {
  const value = parseTypedNumber(text);
  return value !== null && value >= 0 && decimalsOf(value) <= 3 ? value : null;
}

/**
 * The amount excluding tax, against the amounts' date as opened — never the
 * facts' — with what it gives at the sheet's rates as it is typed.
 */
function AmountDialog({
  worksiteId,
  sheet,
  amounts: opened,
  onClose,
  onStale,
}: {
  worksiteId: string;
  sheet: IWorksiteContract;
  amounts: IWorksiteContractAmounts;
  onClose: () => void;
  onStale: () => void;
}) {
  const t = useTranslations('contract.sheet.amounts');
  const save = usePutWorksiteContractAmounts(worksiteId);
  // Held as opened: a refetch meanwhile never sends a fresher date with this value.
  const [amounts] = useState(opened);
  const [typedAmount, setTypedAmount] = useState(amounts.amountExclTax === null ? '' : String(fromStoredAmount(amounts.amountExclTax)));
  const trimmed = typedAmount.trim();
  const dinars = trimmed === '' ? null : dinarsTyped(trimmed);
  const stored = dinars === null ? null : toStoredAmount(dinars);
  const valid = trimmed === '' || (stored !== null && stored <= LIMITS.amountExclTax);
  const preview = worksiteContractAmountsOf(valid ? stored : null, sheet);
  const codes = save.error instanceof ApiError ? (save.error.fields ?? []).map((field) => field.code) : [];

  const submit = () => {
    if (!valid) {
      return;
    }
    save.mutate(
      { expectedUpdatedAt: amounts.updatedAt, amountExclTax: stored },
      {
        onSuccess: onClose,
        onError: (failure) => {
          if (failure instanceof ApiError && failure.fields?.some((field) => field.code === 'form.errors.stale')) {
            onStale();
          }
        },
      },
    );
  };
  const refusal = codes.includes(WORKSITE_CONTRACT_ERRORS.none)
    ? t('none')
    : codes.includes('form.errors.worksiteCompleted')
      ? t('completed')
      : codes.includes('form.errors.stale')
        ? null
        : codes.length > 0
          ? t('invalid')
          : t('saveError');

  return (
    <Dialog
      open
      size="md"
      title={t('editTitle')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!valid} onClick={submit}>
            {t('save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {save.isError && refusal && <Alert tone="danger">{refusal}</Alert>}
        <Field
          label={t('exclTax')}
          inputMode="decimal"
          hint={t('exclTaxHint')}
          value={typedAmount}
          error={valid ? undefined : t('invalid')}
          onChange={(event) => {
            setTypedAmount(event.target.value);
            if (save.isError) {
              save.reset();
            }
          }}
        />
        <p className="text-xs text-fg-muted">{t('previewHint')}</p>
        <Figures figures={preview} />
      </div>
    </Dialog>
  );
}
