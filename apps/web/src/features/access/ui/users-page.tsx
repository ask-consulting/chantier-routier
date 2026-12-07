'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  needsWorksite,
  Permission,
  UserKind,
  type IAccessProfile,
  type IUser,
  type IUserAccess,
} from '@chantia/shared';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Field,
  Select,
  Skeleton,
} from '@/shared/ui';
import { CloseIcon, CreateIcon, EditIcon } from '@/shared/lib/icons';
import { ApiError } from '@/shared/api/http-client';
import { usePermission, useSession } from '@/features/auth';
import {
  useProfiles,
  useSetUserAccesses,
  useSetUserActive,
  useUserAccesses,
  useUsers,
  useWorksiteOptions,
} from '../api/access.queries';
import { filterUsers, NO_FILTERS, scopeSummary, type AccountState, type UserFilters } from '../model/access';

function AccessesEditor({
  user,
  initial,
  profiles,
  onClose,
}: {
  user: IUser;
  initial: readonly IUserAccess[];
  profiles: readonly IAccessProfile[];
  onClose: () => void;
}) {
  const t = useTranslations('access');
  const worksites = useWorksiteOptions(true);
  const save = useSetUserAccesses(user.id);
  const [accesses, setAccesses] = useState<IUserAccess[]>(() =>
    initial.map((access) => ({ ...access, worksiteIds: [...access.worksiteIds] })),
  );
  const name = `${user.firstName} ${user.lastName}`;
  const options = profiles.map((profile) => ({ value: profile.id, label: profile.name }));
  const change = (index: number, patch: Partial<IUserAccess>) =>
    setAccesses((current) => current.map((access, at) => (at === index ? { ...access, ...patch } : access)));
  const toggleWorksite = (index: number, worksiteId: string) => {
    const ids = accesses[index]?.worksiteIds ?? [];
    change(index, {
      worksiteIds: ids.includes(worksiteId) ? ids.filter((id) => id !== worksiteId) : [...ids, worksiteId],
    });
  };
  const lastAdmin = save.error instanceof ApiError && save.error.status === 409;
  const adminsOnly = save.error instanceof ApiError && save.error.status === 403;
  // A profile holding a company permission (workers, clients, fleet, pay…) given on a list of worksites.
  const companyWideProfile =
    save.error instanceof ApiError && (save.error.fields ?? []).some((field) => field.code === 'access.errors.companyWideProfile');
  const permissionsOf = (profileId: string) =>
    profiles.find((profile) => profile.id === profileId)?.permissions ?? [];
  const incomplete = accesses.some((access) => needsWorksite(permissionsOf(access.profileId), access));

  return (
    <Dialog
      open
      size="md"
      placement="end"
      title={t('accessesOf', { name })}
      closeLabel={t('close')}
      busy={save.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            disabled={save.isPending || incomplete}
            onClick={() => save.mutate(accesses, { onSuccess: onClose })}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{user.email}</p>
        {accesses.length === 0 && <Alert tone="signal">{t('noAccess')}</Alert>}
        {accesses.map((access, index) => (
          <fieldset
            key={index}
            className="flex flex-col gap-3 rounded-xl border-2 border-primary/40 p-3"
            aria-label={t('accessNumber', { number: index + 1 })}
          >
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Select
                  label={t('profile')}
                  options={options}
                  value={access.profileId}
                  onChange={(event) => change(index, { profileId: event.target.value })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('removeAccess', { number: index + 1 })}
                onClick={() => setAccesses((current) => current.filter((_, at) => at !== index))}
              >
                <CloseIcon className="size-4" aria-hidden />
              </Button>
            </div>
            <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('onWhich')}>
              <span className="text-sm font-medium">{t('onWhich')}</span>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  className="size-4 accent-primary"
                  checked={access.allWorksites}
                  onChange={() => change(index, { allWorksites: true })}
                />
                {t('allWorksites')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  className="size-4 accent-primary"
                  checked={!access.allWorksites}
                  onChange={() => change(index, { allWorksites: false })}
                />
                {t('someWorksites')}
              </label>
              {needsWorksite(permissionsOf(access.profileId), access) && (
                <p className="text-sm text-signal-on-subtle">{t('pickWorksite')}</p>
              )}
              {!access.allWorksites && (
                <div className="ms-6 flex flex-col gap-1.5">
                  {worksites.isPending && <Skeleton className="h-16 w-full" />}
                  {worksites.data?.map((worksite) => (
                    <Checkbox
                      key={worksite.id}
                      label={worksite.name}
                      checked={access.worksiteIds.includes(worksite.id)}
                      onChange={() => toggleWorksite(index, worksite.id)}
                    />
                  ))}
                </div>
              )}
            </div>
          </fieldset>
        ))}
        <Button
          className="w-fit border-dashed"
          disabled={profiles.length === 0}
          onClick={() =>
            setAccesses((current) => [
              ...current,
              {
                profileId: (profiles.find((profile) => !profile.isAdmin) ?? profiles[0])?.id ?? '',
                allWorksites: false,
                worksiteIds: [],
              },
            ])
          }
        >
          <CreateIcon className="size-4 shrink-0" aria-hidden />
          {t('addAccess')}
        </Button>
        <p className="text-xs text-fg-muted">{t('companyWide')}</p>
        {save.isError && (
          <Alert tone="danger">
            {lastAdmin ? t('lastAdmin') : adminsOnly ? t('adminsOnly') : companyWideProfile ? t('companyWideProfile') : t('saveError')}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Turning an account off or back on, said plainly first: off, the person is
 * out at once and what they recorded keeps their name; nothing is deleted.
 */
export function ActivationDialog({ user, onClose }: { user: IUser; onClose: () => void }) {
  const t = useTranslations('access');
  const activation = useSetUserActive();
  const name = `${user.firstName} ${user.lastName}`;
  const turningOff = user.active;
  const lastAdmin =
    activation.error instanceof ApiError && activation.error.status === 409 && turningOff;
  const adminsOnly = activation.error instanceof ApiError && activation.error.status === 403;

  return (
    <ConfirmDialog
      open
      title={turningOff ? t('deactivateTitle', { name }) : t('reactivateTitle', { name })}
      description={
        <>
          {turningOff ? t('deactivateEffect') : t('reactivateEffect')}
          {activation.isError && (
            <span className="mt-3 block" role="alert">
              <Alert tone="danger">{lastAdmin ? t('lastAdminDeactivate') : adminsOnly ? t('adminsOnly') : t('saveError')}</Alert>
            </span>
          )}
        </>
      }
      confirmLabel={turningOff ? t('deactivate') : t('reactivate')}
      cancelLabel={t('cancel')}
      tone={turningOff ? 'danger' : 'primary'}
      pending={activation.isPending}
      onConfirm={() =>
        activation.mutate({ userId: user.id, active: !turningOff }, { onSuccess: onClose })
      }
      onCancel={onClose}
    />
  );
}

/**
 * « Utilisateurs »: everybody with an account, and what each may do, where —
 * one or more accesses, each a profile on every worksite or on a list.
 * Nobody edits their own, nor turns it off. Deactivated accounts are hidden
 * until asked for: they are history, not the team.
 */
export function UsersPage() {
  const t = useTranslations('access');
  const { user: me } = useSession();
  const canManage = usePermission(Permission.USER_MANAGE);
  const users = useUsers();
  const accesses = useUserAccesses();
  const profiles = useProfiles();
  const worksites = useWorksiteOptions(true);
  const [editing, setEditing] = useState<IUser | null>(null);
  const [toggling, setToggling] = useState<IUser | null>(null);
  const [filters, setFilters] = useState<UserFilters>(NO_FILTERS);
  const filter = (patch: Partial<UserFilters>) => setFilters((current) => ({ ...current, ...patch }));

  const profileName = useMemo(
    () => new Map((profiles.data ?? []).map((profile) => [profile.id, profile.name])),
    [profiles.data],
  );
  const worksiteName = useMemo(
    () => new Map((worksites.data ?? []).map((worksite) => [worksite.id, worksite.name])),
    [worksites.data],
  );
  const accessesOf = (userId: string) =>
    accesses.data?.find((entry) => entry.userId === userId)?.accesses ?? [];
  const pending = users.isPending || accesses.isPending || profiles.isPending;
  // The company's own people: outside parties have their own page (Intervenants).
  const shown = filterUsers(
    (users.data ?? []).filter((user) => user.kind !== UserKind.EXTERNAL),
    accessesOf,
    filters,
  );

  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">{t('usersTitle')}</h1>
          <p className="text-fg-muted">{t('usersIntro')}</p>
        </div>
        {canManage && (
          <ButtonLink href="/settings/invitations" variant="primary">
            <CreateIcon className="size-4 shrink-0" aria-hidden />
            {t('invite')}
          </ButtonLink>
        )}
      </header>

      {/* Every filter with its label drawn, and lined up on the boxes: as the other lists of Paramètres. */}
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4" role="search">
        <Field
          label={t('searchLabel')}
          type="search"
          value={filters.search}
          onChange={(event) => filter({ search: event.target.value })}
          placeholder={t('searchPlaceholder')}
        />
        <Select
          label={t('stateLabel')}
          value={filters.state}
          onChange={(event) => filter({ state: event.target.value as AccountState })}
          options={[
            { value: 'active', label: t('stateActive') },
            { value: 'inactive', label: t('stateInactive') },
            { value: 'all', label: t('stateAll') },
          ]}
        />
        <Select
          label={t('profileFilter')}
          value={filters.profileId}
          onChange={(event) => filter({ profileId: event.target.value })}
          options={[
            { value: '', label: t('anyProfile') },
            ...(profiles.data ?? []).map((profile) => ({ value: profile.id, label: profile.name })),
          ]}
        />
        <Select
          label={t('worksiteFilter')}
          value={filters.worksiteId}
          onChange={(event) => filter({ worksiteId: event.target.value })}
          options={[
            { value: '', label: t('anyWorksite') },
            ...(worksites.data ?? []).map((worksite) => ({ value: worksite.id, label: worksite.name })),
          ]}
        />
      </div>

      {pending && <Skeleton className="h-64 w-full" />}
      {(users.isError || accesses.isError || profiles.isError) && (
        <Alert tone="danger">{t('loadError')}</Alert>
      )}
      {!pending && users.data && shown.length === 0 && (
        <p className="text-fg-muted">{t('noUserMatches')}</p>
      )}
      {!pending && users.data && shown.length > 0 && (
        <Card>
          <ul>
            {shown.map((user) => {
              const name = `${user.firstName} ${user.lastName}`;
              const own = accessesOf(user.id);
              return (
                <li
                  key={user.id}
                  className="flex flex-wrap items-center gap-3 border-t border-border p-4 first:border-t-0"
                >
                  <Avatar name={name} decorative />
                  <div className="flex min-w-48 flex-col">
                    <span className="font-semibold">{name}</span>
                    <span className="text-sm text-fg-muted">{user.email}</span>
                  </div>
                  <ul className="flex flex-1 flex-wrap gap-1.5">
                    {!user.active && <Badge tone="neutral">{t('inactive')}</Badge>}
                    {own.length === 0 && user.active && <Badge tone="signal">{t('noAccessShort')}</Badge>}
                    {own.map((access, index) => (
                      <li
                        key={index}
                        className="rounded-lg border border-border bg-surface px-2.5 py-1 text-sm"
                      >
                        <span className="font-semibold">{profileName.get(access.profileId) ?? '—'}</span>
                        {' · '}
                        {access.allWorksites
                          ? t('allWorksitesShort')
                          : scopeSummary(access.worksiteIds, worksiteName, (count) =>
                              t('worksiteCount', { count }),
                            ) || t('noWorksite')}
                      </li>
                    ))}
                  </ul>
                  {canManage && user.active && user.id !== me?.id && (
                    <Button size="sm" onClick={() => setEditing(user)}>
                      <EditIcon className="size-4 shrink-0" aria-hidden />
                      {t('editAccesses')}
                    </Button>
                  )}
                  {canManage && user.id !== me?.id && (
                    <Button
                      size="sm"
                      variant={user.active ? 'secondary' : 'primary'}
                      onClick={() => setToggling(user)}
                    >
                      {user.active ? t('deactivate') : t('reactivate')}
                    </Button>
                  )}
                  {user.id === me?.id && <span className="text-xs text-fg-muted">{t('itsYou')}</span>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {editing && profiles.data && (
        <AccessesEditor
          user={editing}
          initial={accessesOf(editing.id)}
          profiles={profiles.data}
          onClose={() => setEditing(null)}
        />
      )}
      {toggling && <ActivationDialog user={toggling} onClose={() => setToggling(null)} />}
    </section>
  );
}
