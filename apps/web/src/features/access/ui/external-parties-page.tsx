'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalRole, Permission, UserKind, type IInvitation, type IUser } from '@chantia/shared';
import { Alert, Avatar, Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Select, Skeleton } from '@/shared/ui';
import { CreateIcon } from '@/shared/lib/icons';
import { ApiError } from '@/shared/api/http-client';
import { usePermission, useSession } from '@/features/auth';
import {
  useInviteExternal,
  useProfiles,
  useSaveProfile,
  useUserAccesses,
  useUsers,
  useWorksiteOptions,
} from '../api/access.queries';
import { fitsOutsideParty, OUTSIDE_READER_PROFILE, scopeSummary } from '../model/access';
import { ActivationDialog } from './users-page';

const ROLES = Object.values(ExternalRole);

/**
 * Inviting an outside party — the client, the engineer, the inspection office,
 * the laboratory — onto some worksites, with a profile that fits them: one that
 * reads the worksite and signs off what is theirs, never money, people or the
 * company's settings. The API holds the same line whatever this form sends.
 */
function InviteDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('externals');
  const profiles = useProfiles();
  const worksites = useWorksiteOptions(true);
  const createProfile = useSaveProfile(null);
  const invite = useInviteExternal();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ExternalRole>(ExternalRole.ENGINEER);
  const [profileId, setProfileId] = useState('');
  const [worksiteIds, setWorksiteIds] = useState<string[]>([]);
  const [issued, setIssued] = useState<IInvitation | null>(null);

  // Only what the chosen role may hold (#167): a profile picked for another
  // role that no longer fits gives way to the first that does.
  const fitting = (profiles.data ?? []).filter((profile) => fitsOutsideParty(profile, role));
  const chosen = fitting.some((profile) => profile.id === profileId) ? profileId : (fitting[0]?.id ?? '');
  const complete =
    firstName.trim() !== '' && lastName.trim() !== '' && email.trim() !== '' && chosen !== '' && worksiteIds.length > 0;
  const taken = invite.error instanceof ApiError && invite.error.status === 409;

  const toggle = (id: string) =>
    setWorksiteIds((current) => (current.includes(id) ? current.filter((known) => known !== id) : [...current, id]));

  const submit = () =>
    invite.mutate(
      {
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        externalRole: role,
        accesses: [{ profileId: chosen, allWorksites: false, worksiteIds }],
      },
      { onSuccess: setIssued },
    );

  if (issued) {
    const link = `${typeof window === 'undefined' ? '' : window.location.origin}${issued.invitationPath}`;
    return (
      <Dialog open title={t('invitedTitle', { name: `${issued.user.firstName} ${issued.user.lastName}` })} closeLabel={t('close')} onClose={onClose}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{t('invitedLink')}</p>
          <code className="break-all rounded-lg border border-border bg-surface p-3 text-sm">{link}</code>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      size="md"
      placement="end"
      title={t('inviteTitle')}
      closeLabel={t('close')}
      onClose={onClose}
      busy={invite.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={invite.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={invite.isPending} disabled={!complete} onClick={submit}>
            {t('invite')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('inviteIntro')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('firstName')} value={firstName} onChange={(event) => setFirstName(event.target.value)} />
          <Field label={t('lastName')} value={lastName} onChange={(event) => setLastName(event.target.value)} />
        </div>
        <Field label={t('email')} type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        <Select
          label={t('role')}
          value={role}
          onChange={(event) => setRole(event.target.value as ExternalRole)}
          options={ROLES.map((value) => ({ value, label: t(`roles.${value}`) }))}
        />
        {fitting.length > 0 ? (
          <Select
            label={t('profile')}
            hint={t('profileHint')}
            value={chosen}
            onChange={(event) => setProfileId(event.target.value)}
            options={fitting.map((profile) => ({ value: profile.id, label: profile.name }))}
          />
        ) : (
          !profiles.isPending && (
            <Alert tone="signal">
              <span className="flex flex-wrap items-center justify-between gap-2">
                {t('noOutsideProfile')}
                <Button
                  size="sm"
                  loading={createProfile.isPending}
                  onClick={() =>
                    createProfile.mutate({
                      name: t('readerProfileName'),
                      description: t('readerProfileDescription'),
                      permissions: [...OUTSIDE_READER_PROFILE.permissions],
                    })
                  }
                >
                  {t('createReaderProfile')}
                </Button>
              </span>
            </Alert>
          )
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t('worksites')}</legend>
          {(worksites.data ?? []).map((worksite) => (
            <Checkbox
              key={worksite.id}
              label={worksite.name}
              checked={worksiteIds.includes(worksite.id)}
              onChange={() => toggle(worksite.id)}
            />
          ))}
          {worksiteIds.length === 0 && <p className="text-sm text-fg-muted">{t('pickWorksite')}</p>}
        </fieldset>
        {invite.isError && <Alert tone="danger">{taken ? t('emailTaken') : t('inviteFailed')}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * « Intervenants »: the outside parties of the company's worksites — who, as
 * what, on which worksites — apart from the company's own accounts.
 */
export function ExternalPartiesPage() {
  const t = useTranslations('externals');
  const { user: me } = useSession();
  const canManage = usePermission(Permission.USER_MANAGE);
  const users = useUsers();
  const accesses = useUserAccesses();
  const worksites = useWorksiteOptions(true);
  const [inviting, setInviting] = useState(false);
  const [toggling, setToggling] = useState<IUser | null>(null);

  const worksiteName = useMemo(
    () => new Map((worksites.data ?? []).map((worksite) => [worksite.id, worksite.name])),
    [worksites.data],
  );
  const outside = (users.data ?? []).filter((user) => user.kind === UserKind.EXTERNAL);
  const worksitesOf = (userId: string) =>
    (accesses.data?.find((entry) => entry.userId === userId)?.accesses ?? []).flatMap((access) => access.worksiteIds);

  return (
    <section className="flex flex-col gap-section">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="text-fg-muted">{t('intro')}</p>
        </div>
        {canManage && (
          <Button variant="primary" onClick={() => setInviting(true)}>
            <CreateIcon className="size-4 shrink-0" aria-hidden />
            {t('invite')}
          </Button>
        )}
      </header>

      {(users.isPending || accesses.isPending) && <Skeleton className="h-48 w-full" />}
      {(users.isError || accesses.isError) && <Alert tone="danger">{t('loadError')}</Alert>}
      {users.data && outside.length === 0 && <EmptyState title={t('empty')} description={t('emptyHint')} />}
      {outside.length > 0 && (
        <Card>
          <ul>
            {outside.map((user) => {
              const name = `${user.firstName} ${user.lastName}`;
              const sites = scopeSummary(worksitesOf(user.id), worksiteName, (count) => t('worksiteCount', { count }));
              return (
                <li key={user.id} className="flex flex-wrap items-center gap-3 border-t border-border p-4 first:border-t-0">
                  <Avatar name={name} decorative />
                  <div className="flex min-w-48 flex-col">
                    <span className="font-semibold">{name}</span>
                    <span className="text-sm text-fg-muted">{user.email}</span>
                  </div>
                  <div className="flex flex-1 flex-wrap items-center gap-1.5">
                    {user.externalRole && <Badge tone="info">{t(`roles.${user.externalRole}`)}</Badge>}
                    {!user.active && <Badge tone="neutral">{t('inactive')}</Badge>}
                    {!user.hasPassword && user.active && <Badge tone="signal">{t('pending')}</Badge>}
                    <span className="text-sm text-fg-muted">{sites || t('noWorksite')}</span>
                  </div>
                  {canManage && user.id !== me?.id && (
                    <Button size="sm" variant={user.active ? 'secondary' : 'primary'} onClick={() => setToggling(user)}>
                      {user.active ? t('deactivate') : t('reactivate')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      {toggling && <ActivationDialog user={toggling} onClose={() => setToggling(null)} />}
    </section>
  );
}
