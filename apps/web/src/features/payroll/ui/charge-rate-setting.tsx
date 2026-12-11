'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PAYROLL_ERRORS, Permission, type IPayrollSettings } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, Card, CardBody, CardHeader, CardTitle, Field, Skeleton } from '@/shared/ui';
import { usePayrollSettings, useSavePayrollSettings } from '../api/payroll.queries';
import { CHARGE_RATE_MAX_PERCENT, chargeRateField, formatChargeRate, readChargeRate } from '../model/charge-rate';

/** Where the month's « non réglé » leads, for whoever may set it. */
export const CHARGE_RATE_ANCHOR = 'charge-rate';

/**
 * The company's employer charge rate (docs/34 §4.2): read under
 * `payroll:read`, set under `payroll:manage`. Empty until the company enters
 * the one its accountant gives — no figure is ever proposed.
 */
export function ChargeRateSetting() {
  const t = useTranslations('payroll.chargeRate');
  const locale = useLocale();
  const manages = usePermission(Permission.PAYROLL_MANAGE);
  const settings = usePayrollSettings(true);

  return (
    <Card id={CHARGE_RATE_ANCHOR}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardBody className="flex flex-col gap-3">
        {settings.isPending ? (
          <Skeleton className="h-10" />
        ) : settings.isError ? (
          <Alert tone="danger">{t('loadError')}</Alert>
        ) : manages ? (
          // Keyed on what was read: saved elsewhere, the field starts again from the new value.
          <RateForm key={String(settings.data.employerChargeRateBp ?? '')} settings={settings.data} />
        ) : (
          <p className="text-sm">
            {typeof settings.data.employerChargeRateBp === 'number' ? formatChargeRate(settings.data.employerChargeRateBp, locale) : t('notSet')}
          </p>
        )}
      </CardBody>
    </Card>
  );
}

function RateForm({ settings }: { settings: IPayrollSettings }) {
  const t = useTranslations('payroll.chargeRate');
  const [typed, setTyped] = useState(chargeRateField(settings.employerChargeRateBp));
  const save = useSavePayrollSettings();
  const read = readChargeRate(typed);
  const wrong = typeof read === 'string';
  const refusedRange = save.error instanceof ApiError && (save.error.fields ?? []).some((field) => field.code === PAYROLL_ERRORS.chargeRateRange);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (wrong) {
      return;
    }
    // The rule goes back as it was read: this form changes the rate only.
    save.mutate({ salaryChangeRule: settings.salaryChangeRule, employerChargeRateBp: read });
  };

  const fieldError = wrong ? t(read === 'tooLarge' ? 'tooLarge' : 'notARate', { max: CHARGE_RATE_MAX_PERCENT }) : refusedRange ? t('tooLarge', { max: CHARGE_RATE_MAX_PERCENT }) : undefined;
  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-3">
      <Field
        label={t('label')}
        inputMode="decimal"
        autoComplete="off"
        value={typed}
        onChange={(event) => {
          save.reset();
          setTyped(event.target.value);
        }}
        error={fieldError}
        hint={t('hint')}
      />
      {save.isError && !refusedRange && <Alert tone="danger">{t('saveFailed')}</Alert>}
      {save.isSuccess && <Alert tone="success">{t('saved')}</Alert>}
      <p className="text-xs text-fg-muted">{t('frozen')}</p>
      <div>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={wrong}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
