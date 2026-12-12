'use client';

import { useLocale, useTranslations } from 'next-intl';
import type {
  AcquisitionMethod,
  EquipmentStatus,
  IEquipment,
  IEquipmentCategory,
} from '@chantia/shared';
import { Alert, Button, Card, CardBody, CreationNotice, Drawer, Field, MoneyField, Select, Skeleton } from '@/shared/ui';
import { machineName } from '@/shared/lib/naming';
import { isolate } from '@/shared/lib/told-apart';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useEquipmentCatalog } from '../api/equipment.queries';
import { ACQUISITION_METHODS, EQUIPMENT_STATUSES, labelOf } from '../model/equipment-display';
import { useEquipmentForm, type EquipmentFormValues } from '../model/use-equipment-form';
import { useMaySetMachineMoney } from '../model/use-may-set-machine-money';

/**
 * A machine of the fleet, created or edited in one drawer — what it is, how it
 * was acquired, where it stands.
 *
 * **The money section follows the acquisition method.** A purchase asks for a
 * price and a lifetime, a lease for a payment and an end, a hire for a daily
 * rate — and shows nothing of the others. What the machine will cost per day,
 * and until when it depreciates, is previewed underneath.
 *
 * **The type comes from the catalog, in two steps** — category, then type —
 * because seventy entries in one list is a list nobody reads. A machine the
 * catalog does not know goes under the category's "Autre", with its own
 * designation.
 *
 * **The form waits for the catalog.** Its category and default lifetime come
 * from it; a form mounted before it arrives would start from the wrong ones.
 */
export function EquipmentDrawer({
  open,
  equipment = null,
  onClose,
  onOpen,
}: {
  open: boolean;
  equipment?: IEquipment | null;
  onClose: () => void;
  /** To a machine found in the list, instead of a creation. */
  onOpen: (machine: IEquipment) => void;
}) {
  const t = useTranslations('equipment');
  const catalog = useEquipmentCatalog();

  if (!catalog.data) {
    return (
      <Drawer open={open} title={t('createTitle')} closeLabel={t('close')} onClose={onClose}>
        {catalog.isError ? (
          <Alert tone="danger">{t('catalogError')}</Alert>
        ) : (
          <div className="flex flex-col gap-stack" aria-busy>
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        )}
      </Drawer>
    );
  }

  return (
    <EquipmentForm open={open} equipment={equipment} onClose={onClose} onOpen={onOpen} catalog={catalog.data} />
  );
}

function EquipmentForm({
  open,
  equipment,
  onClose,
  onOpen,
  catalog,
  inline = false,
}: {
  open: boolean;
  equipment: IEquipment | null;
  onClose: () => void;
  /** Only where one is created. */
  onOpen?: (machine: IEquipment) => void;
  catalog: readonly IEquipmentCategory[];
  /** On the machine's page: in a card, and it stays after saving. */
  inline?: boolean;
}) {
  const t = useTranslations('equipment');
  const tMethod = useTranslations('acquisitionMethod');
  const tStatus = useTranslations('equipmentStatus');
  const tFieldError = useTranslations('form.errors');
  const locale = useLocale() as Locale;
  const maySetMoney = useMaySetMachineMoney();
  const form = useEquipmentForm(equipment, catalog, maySetMoney);
  const types = catalog.find((category) => category.id === form.values.category)?.types ?? [];

  const close = (): void => {
    onClose();
    form.reset();
  };
  const closeWhen = async (sent: Promise<boolean>): Promise<void> => {
    // On the page, the saved values stay in the boxes: nothing to close.
    if ((await sent) && !inline) {
      close();
    }
  };

  /** A text box bound to one field, with its error when it has one. */
  const bound = (field: keyof EquipmentFormValues) => ({
    value: form.values[field],
    error: form.fieldErrors[field] && tFieldError(form.fieldErrors[field]),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      form.setValue(field, event.target.value as never),
  });

  /** The same, for an amount. */
  const money = (field: 'purchasePrice' | 'residualValue' | 'monthlyPayment' | 'buyoutValue' | 'dailyRate') => ({
    live: true,
    value: form.values[field],
    error: form.fieldErrors[field] && tFieldError(form.fieldErrors[field]),
    onValue: (typed: string) => form.setValue(field, typed),
  });

  const footer = (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={form.pending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="equipment-form"
            loading={form.pending}
            disabled={!form.isComplete}
          >
            {t('save')}
          </Button>
        </div>
  );
  const notice = form.error ? (
      <Alert tone="danger">{t(`error.${form.error}`)}</Alert>
    ) : (
      form.unanswered && (
        <CreationNotice
          error={form.unanswered}
          found={t('foundAgain', { name: isolate(form.found ? machineName(form.found) : '') })}
          onOpen={() => form.found && onOpen?.(form.found)}
          openLabel={t('openFile')}
          onAnother={() => void closeWhen(form.addAnother())}
          anotherLabel={t('addAnother')}
          disabled={!form.isComplete || form.pending}
        />
      )
    );
  const body = (
      <form
        id="equipment-form"
        onSubmit={(event) => {
          void closeWhen(form.submit(event));
        }}
        className="flex flex-col gap-section"
      >
        <fieldset className="flex min-w-0 flex-col gap-stack">
          <legend className="mb-2 text-sm font-semibold">{t('identification')}</legend>

          <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
            <Select
              label={t('category')}
              options={catalog.map((category) => ({
                value: category.id,
                label: labelOf(category, locale),
              }))}
              value={form.values.category}
              onChange={(event) => form.setValue('category', event.target.value)}
            />
            <Select
              label={t('type')}
              options={[
                { value: '', label: t('pickType') },
                ...types.map((type) => ({ value: type.id, label: labelOf(type, locale) })),
              ]}
              value={form.values.typeId}
              error={form.fieldErrors.typeId && tFieldError(form.fieldErrors.typeId)}
              onChange={(event) => form.setValue('typeId', event.target.value)}
            />
          </div>

          <Field
            label={t('designation')}
            hint={t('designationHint')}
            required
            maxLength={150}
            {...bound('designation')}
          />

          <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
            <Field label={t('fleetNumber')} maxLength={30} {...bound('fleetNumber')} />
            <Field
              label={t('registrationNumber')}
              maxLength={30}
              dir="ltr"
              {...bound('registrationNumber')}
            />
            <Field label={t('brand')} maxLength={60} {...bound('brand')} />
            <Field label={t('model')} maxLength={60} {...bound('model')} />
            <Field label={t('serialNumber')} maxLength={60} dir="ltr" {...bound('serialNumber')} />
            <Field
              label={t('manufactureYear')}
              type="number"
              inputMode="numeric"
              min="1950"
              max="2100"
              {...bound('manufactureYear')}
            />
          </div>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-stack">
          <legend className="mb-2 text-sm font-semibold">{t('acquisition')}</legend>

          <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
            {maySetMoney && (
              <Select
                label={t('acquisitionMethod')}
                options={ACQUISITION_METHODS.map((method) => ({
                  value: method,
                  label: tMethod(method),
                }))}
                value={form.values.acquisitionMethod}
                onChange={(event) =>
                  form.setValue('acquisitionMethod', event.target.value as AcquisitionMethod)
                }
              />
            )}
            {/* Its cost is counted from this date: once recorded, it moves with the money. */}
            {(maySetMoney || !form.isEditing) && (
              <Field
                label={form.owned ? t('purchaseDate') : t('contractStartDate')}
                type="date"
                required
                {...bound('acquisitionDate')}
              />
            )}
          </div>

          <Field
            label={form.owned ? t('seller') : t('lessor')}
            maxLength={150}
            {...bound('supplier')}
          />

          {maySetMoney && form.owned && (
            <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
              <MoneyField
                label={t('purchasePrice')}
                hint={t('purchasePriceHint')}
                required
                {...money('purchasePrice')}
              />
              <MoneyField
                label={t('residualValue')}
                hint={t('residualValueHint')}
                {...money('residualValue')}
              />
              <Field
                label={t('usefulLifeMonths')}
                hint={t('usefulLifeHint')}
                required
                type="number"
                inputMode="numeric"
                min="1"
                max="600"
                {...bound('usefulLifeMonths')}
              />
            </div>
          )}

          {maySetMoney && form.leased && (
            <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
              <MoneyField
                label={t('monthlyPayment')}
                hint={form.isEditing ? t('rateChangeHint') : undefined}
                required
                {...money('monthlyPayment')}
              />
              <Field
                label={t('contractEndDate')}
                type="date"
                required
                min={form.values.acquisitionDate || undefined}
                {...bound('contractEndDate')}
              />
              {form.values.acquisitionMethod === 'leasing' && (
                <MoneyField
                  label={t('buyoutValue')}
                  hint={t('buyoutValueHint')}
                  {...money('buyoutValue')}
                />
              )}
            </div>
          )}

          {maySetMoney && form.hired && (
            <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
              <MoneyField
                label={t('dailyRate')}
                hint={form.isEditing ? t('rateChangeHint') : undefined}
                required
                {...money('dailyRate')}
              />
              <Field
                label={t('rentalEndDate')}
                hint={t('rentalEndHint')}
                type="date"
                min={form.values.acquisitionDate || undefined}
                {...bound('contractEndDate')}
              />
            </div>
          )}

          {!maySetMoney && !form.isEditing && (
            <p className="text-sm text-fg-muted">{t('moneyLaterHint')}</p>
          )}

          {form.preview && (
            <p className="rounded-control bg-surface-muted px-3 py-2 text-sm text-fg-muted">
              {t('dailyCostPreview', {
                amount: formatAmount(form.preview.dailyCost, locale),
              })}
              {form.preview.depreciationEndDate &&
                ` ${t('depreciationEndPreview', {
                  date: formatDate(form.preview.depreciationEndDate, locale),
                })}`}
            </p>
          )}
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-stack">
          <legend className="mb-2 text-sm font-semibold">{t('state')}</legend>
          <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
            <Select
              label={t('status')}
              options={EQUIPMENT_STATUSES.map((status) => ({
                value: status,
                label: tStatus(status),
              }))}
              value={form.values.status}
              onChange={(event) => form.setValue('status', event.target.value as EquipmentStatus)}
            />
            {form.retired && (
              <Field
                label={t('disposalDate')}
                hint={t('disposalDateHint')}
                type="date"
                required
                min={form.values.acquisitionDate || undefined}
                {...bound('disposalDate')}
              />
            )}
          </div>
          <Field label={t('notes')} maxLength={2000} {...bound('notes')} />
        </fieldset>
      </form>
  );

  if (inline) {
    return (
      <Card>
        <CardBody className="flex flex-col gap-section">
          {body}
          {notice}
          {footer}
        </CardBody>
      </Card>
    );
  }
  return (
    <Drawer
      open={open}
      title={form.isEditing ? t('editTitle') : t('createTitle')}
      closeLabel={t('close')}
      onClose={close}
      busy={form.pending}
      notice={notice}
      footer={footer}
    >
      {body}
    </Drawer>
  );
}

/** A machine's form on its page: it waits for the catalog, as the drawer does. */
export function EquipmentEditor({ equipment }: { equipment: IEquipment }) {
  const t = useTranslations('equipment');
  const catalog = useEquipmentCatalog();
  if (catalog.isError) {
    return <Alert tone="danger">{t('catalogError')}</Alert>;
  }
  if (!catalog.data) {
    return <Skeleton className="h-64" />;
  }
  // Remounted on each new version, so the boxes start from what was saved.
  return <EquipmentForm key={equipment.updatedAt ?? equipment.id} open equipment={equipment} onClose={() => {}} catalog={catalog.data} inline />;
}
