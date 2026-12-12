'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { carriesCompanyPrivilege, Permission, UserRole, type IAccessProfile, type IUser, type IWorksiteMember } from '@chantia/shared';
import { Alert, Badge, Button, Checkbox, Dialog, Select, Skeleton } from '@/shared/ui';
import { WorkerIcon } from '@/shared/lib/icons';
import { ApiError } from '@/shared/api/http-client';
import { usePermission, useSession } from '@/features/auth';
import { useAccounts, useMembers, useProfiles, useSetMembers } from '../api/my-worksites.queries';

/**
 * What may be given on one worksite: never the administrator's profile, nor
 * one that changes the company — those are given on every worksite, in
 * Paramètres — nor the old base « Ouvrier » (`worker`): a worker has no
 * account (PO, 2026-12-11), and the profile, still in the companies made
 * before, is never given again.
 */
export const offeredOnWorksite = (profiles: readonly IAccessProfile[]) =>
  profiles.filter((profile) => !profile.isAdmin && !carriesCompanyPrivilege(profile.permissions) && profile.baseKey !== UserRole.WORKER);

/**
 * The profile a newly ticked person starts with, among those offered: the one
 * made from their role, else the first. A `worker` account has no base profile
 * any more (#693): the first offered, never none and never one not offered.
 */
export function defaultProfile(account: IUser, profiles: readonly IAccessProfile[]): string | undefined {
  const offered = offeredOnWorksite(profiles);
  return (offered.find((profile) => profile.baseKey === account.role) ?? offered[0])?.id;
}

function TeamEditor({
  worksiteId,
  members,
  onClose,
}: {
  worksiteId: string;
  members: readonly IWorksiteMember[];
  onClose: () => void;
}) {
  const t = useTranslations('myWorksites');
  const { user: me } = useSession();
  const accounts = useAccounts(true);
  const profiles = useProfiles(true);
  const save = useSetMembers(worksiteId);
  // Who is on this worksite's team, with which profile. Those on every worksite
  // are not: their access is set in Paramètres, not here.
  const [chosen, setChosen] = useState(
    () =>
      new Map(
        members.flatMap((member) =>
          !member.allWorksites && member.profileId ? [[member.userId, member.profileId] as const] : [],
        ),
      ),
  );
  const everywhere = new Map(
    members.filter((member) => member.allWorksites).map((member) => [member.userId, member.profileName]),
  );
  const options = offeredOnWorksite(profiles.data ?? []).map((profile) => ({ value: profile.id, label: profile.name }));
  const refused = save.error instanceof ApiError && save.error.status === 403;

  const toggle = (account: IUser) =>
    setChosen((current) => {
      const next = new Map(current);
      if (!next.delete(account.id)) {
        const profile = defaultProfile(account, profiles.data ?? []);
        if (profile) {
          next.set(account.id, profile);
        }
      }
      return next;
    });
  const pick = (userId: string, profileId: string) =>
    setChosen((current) => new Map(current).set(userId, profileId));

  return (
    <Dialog
      open
      size="md"
      placement="end"
      title={t('editTeam')}
      closeLabel={t('close')}
      busy={save.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            disabled={save.isPending || !accounts.data || !profiles.data}
            onClick={() =>
              save.mutate(
                [...chosen].map(([userId, profileId]) => ({ userId, profileId })),
                { onSuccess: onClose },
              )
            }
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('teamHint')}</p>
        {(accounts.isPending || profiles.isPending) && <Skeleton className="h-24 w-full" />}
        {(accounts.isError || profiles.isError) && <Alert tone="danger">{t('loadError')}</Alert>}
        {profiles.data &&
          accounts.data?.map((account) => {
            const name = `${account.firstName} ${account.lastName}`;
            const onAll = everywhere.get(account.id);
            if (onAll) {
              return (
                <Checkbox
                  key={account.id}
                  label={name}
                  hint={t('onEveryWorksite', { profile: onAll })}
                  checked
                  disabled
                  onChange={() => undefined}
                />
              );
            }
            const profileId = chosen.get(account.id);
            if (account.id === me?.id) {
              // One's own line is somebody else's to change.
              return (
                <Checkbox
                  key={account.id}
                  label={name}
                  hint={t('itsYou')}
                  checked={profileId !== undefined}
                  disabled
                  onChange={() => undefined}
                />
              );
            }
            return (
              <div key={account.id} className="flex flex-wrap items-center justify-between gap-2">
                <Checkbox label={name} checked={profileId !== undefined} onChange={() => toggle(account)} />
                {profileId !== undefined && (
                  <div className="w-48">
                    <Select
                      label={t('profileOf', { name })}
                      labelHidden
                      options={options}
                      value={profileId}
                      onChange={(event) => pick(account.id, event.target.value)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        {save.isError && <Alert tone="danger">{refused ? t('notYours') : t('saveError')}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * Who works on a worksite, and with which profile — it is their access: what
 * they may do there, and the worksite appearing in their switcher. People who
 * hold every worksite are listed too, marked as such.
 */
export function WorksiteMembers({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('myWorksites');
  const canManage = usePermission(Permission.WORKSITE_MANAGE, worksiteId);
  const members = useMembers(worksiteId);
  const [editing, setEditing] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing(true)}>
            <WorkerIcon className="size-4 shrink-0" aria-hidden />
            {t('editTeam')}
          </Button>
        </div>
      )}
      {members.isPending && <Skeleton className="h-24 w-full" />}
      {members.data?.length === 0 && <p className="text-sm text-fg-muted">{t('noMembers')}</p>}
      <ul>
        {members.data?.map((member) => (
          <li
            key={`${member.userId}-${member.profileId}-${member.allWorksites}`}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border py-3 first:border-t-0"
          >
            <span className="text-sm font-medium">
              {member.firstName} {member.lastName}
            </span>
            <span className="flex items-center gap-2 text-xs text-fg-muted">
              {member.profileName}
              {member.allWorksites && <Badge tone="neutral">{t('everyWorksite')}</Badge>}
            </span>
          </li>
        ))}
      </ul>
      {editing && members.data && (
        <TeamEditor worksiteId={worksiteId} members={members.data} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}
