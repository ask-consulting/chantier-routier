'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, type IOrganization } from '@chantia/shared';
import { Alert, Badge, Button, Card, Checkbox, Dialog, Field, Skeleton } from '@/shared/ui';
import type { Locale } from '@/shared/i18n/config';
import { formatMoment } from '@/shared/lib/format';
import { usePermission } from '@/features/auth';
import { StorageUsage } from './storage';
import {
  useAssistantHistory,
  useOrganization,
  useSetAssistant,
  useUpdateOrganization,
} from '../api/organization.queries';

const FIELDS = ['name', 'legalName', 'taxId', 'address', 'phone', 'email'] as const;
type FieldKey = (typeof FIELDS)[number];

function Details({ organization, editable }: { organization: IOrganization; editable: boolean }) {
  const t = useTranslations('organization');
  const save = useUpdateOrganization();
  const [values, setValues] = useState<Record<FieldKey, string>>(() =>
    Object.fromEntries(FIELDS.map((key) => [key, organization[key] ?? ''])) as Record<FieldKey, string>,
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({
      name: values.name.trim(),
      ...Object.fromEntries(FIELDS.filter((key) => key !== 'name').map((key) => [key, values[key].trim() || null])),
    });
  };

  return (
    <Card className="flex flex-col gap-4 p-4">
      <h2 className="text-lg font-semibold">{t('details')}</h2>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((key) => (
          <Field
            key={key}
            label={t(`field.${key}`)}
            hint={key === 'taxId' ? t('taxIdHint') : undefined}
            type={key === 'email' ? 'email' : 'text'}
            required={key === 'name'}
            disabled={!editable}
            value={values[key]}
            onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
          />
        ))}
        <Field label={t('field.currency')} hint={t('currencyHint')} value={organization.currency} disabled />
        {editable && (
          <div className="flex items-center justify-end gap-3 sm:col-span-2">
            {save.isSuccess && <span className="text-sm text-success-on-subtle">{t('saved')}</span>}
            {save.isError && <Alert tone="danger">{t('saveError')}</Alert>}
            <Button type="submit" variant="primary" disabled={save.isPending || values.name.trim() === ''}>
              {t('save')}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

/**
 * The AI assistant, off until somebody who may manage the company turns it on,
 * knowing what that sends where. Each change is kept: who, and when.
 */
function Assistant({ organization, editable }: { organization: IOrganization; editable: boolean }) {
  const t = useTranslations('organization');
  const locale = useLocale() as Locale;
  const toggle = useSetAssistant();
  const history = useAssistantHistory();
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const { enabled, since, by } = organization.assistant;
  const when = (iso: string) => formatMoment(iso, locale);

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">{t('assistant.title')}</h2>
          <Badge tone={enabled ? 'success' : 'neutral'} dot>
            {enabled ? t('assistant.on') : t('assistant.off')}
          </Badge>
        </div>
        {editable && (
          <Button
            variant={enabled ? 'secondary' : 'primary'}
            disabled={toggle.isPending}
            onClick={() => (enabled ? toggle.mutate(false) : setConfirming(true))}
          >
            {enabled ? t('assistant.turnOff') : t('assistant.turnOn')}
          </Button>
        )}
      </div>
      <p className="text-sm text-fg-muted">{t('assistant.what')}</p>
      {since && by && (
        <p className="text-sm">{t(enabled ? 'assistant.onSince' : 'assistant.offSince', { by, when: when(since) })}</p>
      )}
      {toggle.isError && <Alert tone="danger">{t('saveError')}</Alert>}
      {(history.data?.length ?? 0) > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">{t('assistant.history')}</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {history.data?.map((consent) => (
              <li key={consent.id} className="text-fg-muted">
                {t(consent.enabled ? 'assistant.turnedOn' : 'assistant.turnedOff', { by: consent.by, when: when(consent.at) })}
              </li>
            ))}
          </ul>
        </details>
      )}

      <Dialog
        open={confirming}
        title={t('assistant.confirmTitle')}
        closeLabel={t('cancel')}
        busy={toggle.isPending}
        onClose={() => {
          setConfirming(false);
          setUnderstood(false);
        }}
        footer={
          <>
            <Button
              onClick={() => {
                setConfirming(false);
                setUnderstood(false);
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!understood || toggle.isPending}
              onClick={() =>
                toggle.mutate(true, {
                  onSuccess: () => {
                    setConfirming(false);
                    setUnderstood(false);
                  },
                })
              }
            >
              {t('assistant.turnOn')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm">{t('assistant.consent')}</p>
          <Checkbox
            label={t('assistant.understood')}
            checked={understood}
            onChange={() => setUnderstood((value) => !value)}
          />
        </div>
      </Dialog>
    </Card>
  );
}

/** Paramètres › Entreprise › Organisation: the company's facts, and its AI assistant. */
export function OrganizationPage() {
  const t = useTranslations('organization');
  const editable = usePermission(Permission.ORGANIZATION_MANAGE);
  const organization = useOrganization();

  return (
    <section className="flex max-w-3xl flex-col gap-section">
      <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
      {organization.isPending && <Skeleton className="h-64 w-full" />}
      {organization.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {organization.data && (
        <>
          <Details organization={organization.data} editable={editable} />
          {editable && <StorageUsage />}
          <Assistant organization={organization.data} editable={editable} />
        </>
      )}
    </section>
  );
}
