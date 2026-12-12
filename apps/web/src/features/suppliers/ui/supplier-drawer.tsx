'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ICreateSupplier, ISupplier } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { savedNothing } from '@/shared/lib/request-id';
import { Alert, Button, Drawer, Field } from '@/shared/ui';
import { useSaveSupplier } from '../api/supplier.queries';

type Values = Record<keyof ICreateSupplier, string>;

function valuesOf(supplier: ISupplier | null): Values {
  return {
    name: supplier?.name ?? '',
    taxId: supplier?.taxId ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    notes: supplier?.notes ?? '',
  };
}

/** A blank box is sent as `null`, so editing can clear a field. */
function payloadOf(values: Values): ICreateSupplier {
  const orNull = (value: string): string | null => value.trim() || null;
  return {
    name: values.name.trim(),
    taxId: orNull(values.taxId),
    phone: orNull(values.phone),
    email: orNull(values.email),
    address: orNull(values.address),
    notes: orNull(values.notes),
  };
}

/**
 * A supplier, created or edited in one drawer. The tax id clash is the error
 * the server is expected to give — it lands under its field, not as an alert.
 */
export function SupplierDrawer({
  open,
  supplier = null,
  onClose,
}: {
  open: boolean;
  /** `null` creates; anything else edits that supplier. */
  supplier?: ISupplier | null;
  onClose: () => void;
}) {
  const t = useTranslations('suppliers');
  const tCommon = useTranslations('common');
  const tForm = useTranslations('form.errors');
  const [values, setValues] = useState<Values>(() => valuesOf(supplier));
  const save = useSaveSupplier();

  const set = (field: keyof Values) => (event: React.ChangeEvent<HTMLInputElement>) => {
    save.reset();
    setValues((current) => ({ ...current, [field]: event.target.value }));
  };

  const close = (): void => {
    save.reset();
    setValues(valuesOf(supplier));
    onClose();
  };

  // A creation whose answer never came: neither a failure, nor a number taken.
  const maybeSaved = save.isError && !supplier && !savedNothing(save.error);
  const taxIdTaken = save.error instanceof ApiError && save.error.status === 409 && !maybeSaved;
  const fieldError = (field: keyof Values) => (field === 'taxId' && taxIdTaken ? tForm('supplierTaxIdTaken') : undefined);
  const failed = save.isError && !taxIdTaken && !maybeSaved;

  return (
    <Drawer
      open={open}
      title={supplier ? t('editTitle') : t('createTitle')}
      closeLabel={t('close')}
      onClose={close}
      busy={save.isPending}
      notice={
        maybeSaved ? <Alert tone="signal">{tCommon('maybeSaved')}</Alert> : failed && <Alert tone="danger">{t('saveFailed')}</Alert>
      }
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="supplier-form"
            loading={save.isPending}
            disabled={!values.name.trim()}
          >
            {t('save')}
          </Button>
        </div>
      }
    >
      <form
        id="supplier-form"
        className="flex flex-col gap-stack"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ id: supplier?.id, data: payloadOf(values) }, { onSuccess: close });
        }}
      >
        <Field label={t('name')} required maxLength={150} value={values.name} onChange={set('name')} error={fieldError('name')} />
        <Field
          label={t('taxId')}
          hint={t('taxIdHint')}
          maxLength={30}
          dir="ltr"
          value={values.taxId}
          onChange={set('taxId')}
          error={fieldError('taxId')}
        />
        <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
          <Field label={t('phone')} type="tel" dir="ltr" maxLength={30} value={values.phone} onChange={set('phone')} error={fieldError('phone')} />
          <Field label={t('email')} type="email" dir="ltr" maxLength={200} value={values.email} onChange={set('email')} error={fieldError('email')} />
        </div>
        <Field label={t('address')} maxLength={300} value={values.address} onChange={set('address')} error={fieldError('address')} />
        <Field label={t('notes')} hint={t('notesHint')} maxLength={2000} value={values.notes} onChange={set('notes')} error={fieldError('notes')} />
      </form>
    </Drawer>
  );
}
