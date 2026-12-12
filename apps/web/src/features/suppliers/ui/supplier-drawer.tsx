'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ICreateSupplier, ISupplier } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { foundRow, leftUnknown } from '@/shared/api/create-again';
import { isolate } from '@/shared/lib/told-apart';
import { Alert, Button, CreationNotice, Drawer, Field } from '@/shared/ui';
import { useCreateSupplier, useUpdateSupplier } from '../api/supplier.queries';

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
  onOpen,
}: {
  open: boolean;
  /** `null` creates; anything else edits that supplier. */
  supplier?: ISupplier | null;
  onClose: () => void;
  /** To a supplier found in the list, instead of a creation. */
  onOpen: (supplier: ISupplier) => void;
}) {
  const t = useTranslations('suppliers');
  const tForm = useTranslations('form.errors');
  const [values, setValues] = useState<Values>(() => valuesOf(supplier));
  const create = useCreateSupplier();
  const update = useUpdateSupplier();
  const error = create.error ?? update.error;
  const pending = create.isPending || update.isPending;
  // A creation whose answer never came: neither a failure, nor a number taken.
  const unanswered = leftUnknown(create.error) !== null;
  const found = foundRow<ISupplier>(create.error);

  const reset = (): void => {
    create.reset();
    update.reset();
  };

  const set = (field: keyof Values) => (event: React.ChangeEvent<HTMLInputElement>) => {
    // A refusal was about what was in the boxes; a send with no answer is not.
    if (!unanswered) {
      reset();
    }
    setValues((current) => ({ ...current, [field]: event.target.value }));
  };

  const close = (): void => {
    reset();
    create.forget();
    setValues(valuesOf(supplier));
    onClose();
  };

  const send = (): void => {
    const data = payloadOf(values);
    if (supplier) {
      update.mutate({ id: supplier.id, data }, { onSuccess: close });
    } else {
      create.mutate(data, { onSuccess: close });
    }
  };

  const taxIdTaken = error instanceof ApiError && error.status === 409 && !unanswered;
  const fieldError = (field: keyof Values) => (field === 'taxId' && taxIdTaken ? tForm('supplierTaxIdTaken') : undefined);
  const failed = error !== null && !taxIdTaken && !unanswered;

  return (
    <Drawer
      open={open}
      title={supplier ? t('editTitle') : t('createTitle')}
      closeLabel={t('close')}
      onClose={close}
      busy={pending}
      notice={
        unanswered ? (
          <CreationNotice
            error={create.error}
            found={t('foundAgain', { name: isolate(found?.name ?? '') })}
            onOpen={() => found && onOpen(found)}
            onAnother={() => {
              create.another();
              send();
            }}
            disabled={!values.name.trim() || pending}
          />
        ) : (
          failed && <Alert tone="danger">{t('saveFailed')}</Alert>
        )
      }
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="supplier-form"
            loading={pending}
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
          send();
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
