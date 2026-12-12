'use client';

import { useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ClientType, Permission, type IClient, type IClientSummary, clientNameIsComplete } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { foundRow, leftUnknown } from '@/shared/api/create-again';
import { isolate } from '@/shared/lib/told-apart';
import { Alert, Button, CreationNotice, Field, Select } from '@/shared/ui';
import { pickerLabels } from '@/shared/lib/naming';
import { useClientOptions, useCreateClientToPick } from '../api/client.queries';
import { CLIENT_TYPES } from '../model/client-display';

/** What tells two clients of the same name apart here: a contact's phone, or the town billed. */
const phoneOrCity = ({ contacts, billingAddress }: IClient): string | null =>
  contacts.map((contact) => contact.mobilePhone ?? contact.landlinePhone).find(Boolean) ?? billingAddress.city;

/**
 * A picker over every client of the organization, for another screen to
 * embed — today the worksite drawer, through its route (features do not
 * import each other; see `eslint.config.mjs`).
 *
 * `current` keeps the value visible even when it is not in the list — a
 * client deleted since, or a list still loading — rather than silently
 * showing "no client" for a worksite that has one.
 *
 * With `client:manage`, a client is created from here, without leaving the
 * form it is picked for — its name only, the rest from the Clients screen —
 * and picked at once.
 */
export function ClientSelect({
  label,
  value,
  onChange,
  error,
  current = null,
}: {
  label: string;
  /** A client id, or `''` for none. */
  value: string;
  onChange: (clientId: string) => void;
  error?: string;
  current?: IClientSummary | null;
}) {
  const t = useTranslations('clients');
  const { data, isPending } = useClientOptions();

  const clients = data?.items ?? [];
  const names = pickerLabels(clients, (client) => client.displayName, phoneOrCity);
  const listed = clients.map((client, index) => ({ value: client.id, label: names[index]! }));
  const options = [
    { value: '', label: t('noClientOption') },
    ...(current && !listed.some((option) => option.value === current.id)
      ? [{ value: current.id, label: current.displayName }]
      : []),
    ...listed,
  ];

  const canCreate = usePermission(Permission.CLIENT_MANAGE);
  const [creating, setCreating] = useState(false);
  /** Created, but which one it is could not be told. */
  const [toPick, setToPick] = useState(false);

  return (
    <div className="flex flex-col gap-2">
      <Select
        label={label}
        options={options}
        value={value}
        disabled={isPending && !current}
        error={error}
        hint={!isPending && listed.length === 0 ? t(canCreate ? 'noClientYetCreate' : 'noClientYet') : undefined}
        onChange={(event) => {
          setToPick(false);
          onChange(event.target.value);
        }}
      />
      {toPick && <Alert tone="success">{t('quickCreatedToPick')}</Alert>}
      {canCreate &&
        (creating ? (
          <QuickClient
            onCreated={(id) => {
              setCreating(false);
              setToPick(id === null);
              if (id !== null) {
                onChange(id);
              }
            }}
            onCancel={() => setCreating(false)}
          />
        ) : (
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setCreating(true)}>
            {t('quickCreate')}
          </Button>
        ))}
    </div>
  );
}

/**
 * A client by its name alone. Not a `<form>`: it sits inside the worksite's
 * own, so Enter here creates the client rather than sending the worksite.
 */
function QuickClient({ onCreated, onCancel }: { /** Null: created, to be picked from the list. */ onCreated: (clientId: string | null) => void; onCancel: () => void }) {
  const t = useTranslations('clients');
  const tType = useTranslations('clientType');
  const create = useCreateClientToPick();
  const [type, setType] = useState<ClientType>(ClientType.LEGAL_ENTITY);
  const [legalName, setLegalName] = useState('');
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const unanswered = leftUnknown(create.error) !== null;
  const found = foundRow<IClient>(create.error);
  const isPerson = type === ClientType.INDIVIDUAL;
  /** A name typed again: the last refusal no longer stands — a send with no answer still does. */
  const typed = (set: (value: string) => void, value: string) => {
    if (!unanswered) {
      create.reset();
    }
    set(value);
  };
  // Never `required`: these boxes sit inside the worksite's form, and a box
  // left empty here must not stop the worksite from being sent.
  const ready = clientNameIsComplete({ type, legalName, firstName, lastName });

  const send = () => {
    if (!ready || create.isPending) {
      return;
    }
    create.mutate(
      isPerson
        ? { type, lastName: lastName.trim(), firstName: firstName.trim(), legalName: null }
        : { type, legalName: legalName.trim(), firstName: null, lastName: null },
      { onSuccess: (client) => onCreated(client?.id ?? null) },
    );
  };
  const onEnter = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      send();
    }
  };

  return (
    <div role="group" aria-label={t('quickCreateTitle')} className="flex flex-col gap-2 rounded-control border border-border p-3">
      <Select
        label={t('type')}
        options={CLIENT_TYPES.map((one) => ({ value: one, label: tType(one) }))}
        value={type}
        onChange={(event) => setType(event.target.value as ClientType)}
      />
      {isPerson ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('lastName')} aria-required maxLength={100} value={lastName} onChange={(event) => typed(setLastName, event.target.value)} onKeyDown={onEnter} />
          <Field label={t('firstName')} aria-required maxLength={100} value={firstName} onChange={(event) => typed(setFirstName, event.target.value)} onKeyDown={onEnter} />
        </div>
      ) : (
        <Field label={t('legalName')} aria-required maxLength={200} value={legalName} onChange={(event) => typed(setLegalName, event.target.value)} onKeyDown={onEnter} />
      )}
      {unanswered ? (
        <CreationNotice
          error={create.error}
          found={t('foundAgain', { name: isolate(found?.displayName ?? '') })}
          onOpen={() => found && onCreated(found.id)}
          openLabel={t('pickFound')}
          onAnother={() => {
            create.another();
            send();
          }}
          disabled={!ready || create.isPending}
        />
      ) : (
        create.isError && <Alert tone="danger">{t('quickCreateFailed')}</Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel} disabled={create.isPending}>
          {t('cancel')}
        </Button>
        <Button size="sm" variant="primary" onClick={send} loading={create.isPending} disabled={!ready}>
          {t('quickCreateSave')}
        </Button>
      </div>
    </div>
  );
}
