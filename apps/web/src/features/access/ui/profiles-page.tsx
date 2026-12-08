'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Permission, type IAccessProfile } from '@chantia/shared';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  Card,
  ConfirmDialog,
  EmptyState,
  Skeleton,
} from '@/shared/ui';
import { CreateIcon, DeleteIcon, EditIcon } from '@/shared/lib/icons';
import { usePermission } from '@/features/auth';
import { useDeleteProfile, useProfiles } from '../api/access.queries';
import { permissionKey } from '../model/access';

/** A few of its permissions, to tell profiles apart at a glance. */
const SAMPLE = 3;

function ProfileCard({
  profile,
  canManage,
  onDelete,
}: {
  profile: IAccessProfile;
  canManage: boolean;
  onDelete: (profile: IAccessProfile) => void;
}) {
  const t = useTranslations('access');
  const sample = profile.isAdmin ? [] : profile.permissions.slice(0, SAMPLE);

  return (
    <Card className="flex flex-wrap items-center gap-4 p-4">
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{profile.name}</h2>
          <Badge tone={profile.baseKey ? 'neutral' : 'signal'}>
            {profile.baseKey ? t('base') : t('custom')}
          </Badge>
        </div>
        {profile.description && <p className="text-sm text-fg-muted">{profile.description}</p>}
        <ul className="flex flex-wrap gap-1.5">
          {profile.isAdmin ? (
            <li className="rounded-md bg-surface-muted px-2 py-0.5 text-xs">{t('everything')}</li>
          ) : (
            sample.map((permission) => (
              <li key={permission} className="rounded-md bg-surface-muted px-2 py-0.5 text-xs">
                {t(`permission.${permissionKey(permission)}`)}
              </li>
            ))
          )}
          {profile.permissions.length > sample.length && !profile.isAdmin && (
            <li className="px-1 text-xs text-fg-muted">
              {t('andMore', { count: profile.permissions.length - sample.length })}
            </li>
          )}
        </ul>
      </div>
      <dl className="flex gap-6 text-center">
        <div>
          <dt className="text-xs text-fg-muted">{t('permissionsCount')}</dt>
          <dd className="text-xl font-semibold tabular-nums">
            {profile.isAdmin ? t('all') : profile.permissions.length}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">{t('peopleCount')}</dt>
          <dd className="text-xl font-semibold tabular-nums">{profile.userCount}</dd>
        </div>
      </dl>
      <div className="flex gap-2">
        <ButtonLink href={`/settings/profiles/${profile.id}`} size="sm">
          <EditIcon className="size-4 shrink-0" aria-hidden />
          {profile.isAdmin || !canManage ? t('view') : t('edit')}
        </ButtonLink>
        {canManage && !profile.isAdmin && (
          <ButtonLink href={`/settings/profiles/new?from=${profile.id}`} size="sm" variant="ghost">
            {t('duplicate')}
          </ButtonLink>
        )}
        {canManage && !profile.isAdmin && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('deleteNamed', { name: profile.name })}
            title={profile.userCount > 0 ? t('inUse') : undefined}
            disabled={profile.userCount > 0}
            onClick={() => onDelete(profile)}
          >
            <DeleteIcon className="size-4" aria-hidden />
          </Button>
        )}
      </div>
    </Card>
  );
}

/**
 * « Profils et permissions »: the sets of permissions the company gives to
 * people. A base profile is one of the four former roles; the administrator's
 * is locked, the others can be changed, and any can be duplicated as a start.
 */
export function ProfilesPage() {
  const t = useTranslations('access');
  const canManage = usePermission(Permission.USER_MANAGE);
  const profiles = useProfiles();
  const remove = useDeleteProfile();
  const [deleting, setDeleting] = useState<IAccessProfile | null>(null);

  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">{t('profilesTitle')}</h1>
          <p className="text-fg-muted">{t('profilesIntro')}</p>
        </div>
        {canManage && (
          <ButtonLink href="/settings/profiles/new" variant="primary">
            <CreateIcon className="size-4 shrink-0" aria-hidden />
            {t('newProfile')}
          </ButtonLink>
        )}
      </header>

      {profiles.isPending && <Skeleton className="h-64 w-full" />}
      {profiles.isError && <Alert tone="danger">{t('loadError')}</Alert>}
      {profiles.data?.length === 0 && <EmptyState title={t('noProfiles')} />}
      <div className="flex flex-col gap-3">
        {profiles.data?.map((profile) => (
          <ProfileCard key={profile.id} profile={profile} canManage={canManage} onDelete={setDeleting} />
        ))}
      </div>
      {remove.isError && <Alert tone="danger">{t('deleteError')}</Alert>}

      <ConfirmDialog
        open={deleting !== null}
        title={t('deleteTitle', { name: deleting?.name ?? '' })}
        description={t('deleteDescription')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        pending={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
      />
    </section>
  );
}
