'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import { Alert, Button, Checkbox, Dialog, Skeleton } from '@/shared/ui';
import { WorkerIcon } from '@/shared/lib/icons';
import { usePermission } from '@/features/auth';
import { useAccounts, useMembers, useSetMembers } from '../api/my-worksites.queries';

function TeamEditor({
  worksiteId,
  current,
  onClose,
}: {
  worksiteId: string;
  current: string[];
  onClose: () => void;
}) {
  const t = useTranslations('myWorksites');
  const tRole = useTranslations('userRole');
  const accounts = useAccounts(true);
  const save = useSetMembers(worksiteId);
  const [chosen, setChosen] = useState(() => new Set(current));
  const toggle = (id: string) =>
    setChosen((set) => {
      const next = new Set(set);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  return (
    <Dialog
      open
      title={t('editTeam')}
      closeLabel={t('close')}
      busy={save.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            disabled={save.isPending || !accounts.data}
            onClick={() => save.mutate([...chosen], { onSuccess: onClose })}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('teamHint')}</p>
        {accounts.isPending && <Skeleton className="h-24 w-full" />}
        {accounts.isError && <Alert tone="danger">{t('loadError')}</Alert>}
        {accounts.data?.map((account) => (
          <Checkbox
            key={account.id}
            label={`${account.firstName} ${account.lastName}`}
            hint={tRole(account.role)}
            checked={chosen.has(account.id)}
            onChange={() => toggle(account.id)}
          />
        ))}
        {save.isError && <Alert tone="danger">{t('saveError')}</Alert>}
      </div>
    </Dialog>
  );
}

/** Who works on a worksite: the accounts that see it in their switcher. */
export function WorksiteMembers({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('myWorksites');
  const tRole = useTranslations('userRole');
  const canManage = usePermission(Permission.WORKSITE_MANAGE);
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
            key={member.userId}
            className="flex items-center justify-between gap-3 border-t border-border py-3 first:border-t-0"
          >
            <span className="text-sm font-medium">
              {member.firstName} {member.lastName}
            </span>
            <span className="text-xs text-fg-muted">{tRole(member.role)}</span>
          </li>
        ))}
      </ul>
      {editing && members.data && (
        <TeamEditor
          worksiteId={worksiteId}
          current={members.data.map((member) => member.userId)}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}

