'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Permission, type IAccessProfile } from '@chantia/shared';
import { Alert, Button, ButtonLink, Card, Checkbox, EmptyState, Field, Skeleton } from '@/shared/ui';
import { BackIcon } from '@/shared/lib/icons';
import { ApiError } from '@/shared/api/http-client';
import { usePermission } from '@/features/auth';
import { useProfile, useSaveProfile } from '../api/access.queries';
import { CATALOG_BY_SCOPE, managesWithoutReading, permissionKey, togglePermission } from '../model/access';

function Form({ profile, copy }: { profile: IAccessProfile | null; copy: boolean }) {
  const t = useTranslations('access');
  const router = useRouter();
  const canManage = usePermission(Permission.USER_MANAGE);
  const editingId = profile && !copy ? profile.id : null;
  const save = useSaveProfile(editingId);
  const locked = Boolean(profile?.isAdmin && !copy) || !canManage;
  const [name, setName] = useState(profile ? (copy ? t('copyOf', { name: profile.name }) : profile.name) : '');
  const [description, setDescription] = useState(profile?.description ?? '');
  const [chosen, setChosen] = useState<ReadonlySet<Permission>>(() => new Set(profile?.permissions ?? []));

  const nameTaken = save.error instanceof ApiError && save.error.status === 409;
  // Saved before the two went together: said, never put right in silence — the administrator chooses.
  const unread = !profile?.isAdmin && managesWithoutReading(chosen);
  const refusedUnread =
    unread && save.error instanceof ApiError && (save.error.fields ?? []).some((field) => field.code === 'access.errors.manageNeedsRead');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (locked || name.trim() === '') {
      return;
    }
    save.mutate(
      { name: name.trim(), description: description.trim() || null, permissions: [...chosen] },
      { onSuccess: () => router.push('/settings/profiles') },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-section">
      {profile?.isAdmin && !copy && <Alert tone="info">{t('adminLocked')}</Alert>}
      <Card className="flex flex-wrap gap-4 p-4">
        <div className="min-w-60 flex-1">
          <Field
            label={t('name')}
            value={name}
            required
            maxLength={60}
            disabled={locked}
            error={nameTaken ? t('nameTaken') : undefined}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="min-w-72 flex-[2]">
          <Field
            label={t('description')}
            value={description}
            maxLength={240}
            disabled={locked}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </Card>

      {CATALOG_BY_SCOPE.map(({ scope, domains }) => (
        <section key={scope} className="flex flex-col gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t(`scope.${scope}.title`)}</h2>
            <p className="text-sm text-fg-muted">{t(`scope.${scope}.hint`)}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {domains.map((domain) => (
              <fieldset
                key={domain.key}
                className="flex flex-col gap-2 rounded-xl border border-border bg-surface-raised p-3"
              >
                <legend className="px-1 font-semibold">{t(`domain.${domain.key}`)}</legend>
                {domain.permissions.map((permission) => (
                  <Checkbox
                    key={permission}
                    label={t(`permission.${permissionKey(permission)}`)}
                    hint={permission === Permission.HSE_MANAGE ? t('manageWithRead') : undefined}
                    checked={profile?.isAdmin && !copy ? true : chosen.has(permission)}
                    disabled={locked}
                    onChange={() => setChosen((current) => togglePermission(current, permission))}
                  />
                ))}
                {domain.key === 'hse' && unread && <Alert tone="signal">{t('errors.manageNeedsRead')}</Alert>}
              </fieldset>
            ))}
          </div>
        </section>
      ))}

      {save.isError && !nameTaken && <Alert tone="danger">{t(refusedUnread ? 'errors.manageNeedsRead' : 'saveError')}</Alert>}
      {!locked && (
        <Card className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 p-3">
          <span className="text-sm text-fg-muted">
            {t('summary', { count: chosen.size, people: editingId ? (profile?.userCount ?? 0) : 0 })}
          </span>
          <div className="flex gap-2">
            <ButtonLink href="/settings/profiles">{t('cancel')}</ButtonLink>
            <Button type="submit" variant="primary" disabled={save.isPending || name.trim() === ''}>
              {t('saveProfile')}
            </Button>
          </div>
        </Card>
      )}
    </form>
  );
}

/**
 * A profile, to create, change or read. `from`: an existing profile to start
 * a new one from — « Dupliquer ». The administrator's reads only: it holds
 * every permission and stays that way.
 */
export function ProfileEditor({ id, from }: { id?: string; from?: string }) {
  const t = useTranslations('access');
  const source = id ?? from ?? null;
  const profile = useProfile(source);

  return (
    <section className="flex flex-col gap-4">
      <ButtonLink href="/settings/profiles" variant="ghost" size="sm" className="-ms-3 w-fit">
        <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
        {t('profilesTitle')}
      </ButtonLink>
      <h1 className="text-2xl font-semibold tracking-tight">
        {id ? (profile.data?.name ?? t('profilesTitle')) : t('newProfile')}
      </h1>
      {source && profile.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : source && !profile.data ? (
        <EmptyState
          title={t('notFound')}
          action={<ButtonLink href="/settings/profiles">{t('profilesTitle')}</ButtonLink>}
        />
      ) : (
        <Form profile={profile.data ?? null} copy={!id && Boolean(from)} />
      )}
    </section>
  );
}
