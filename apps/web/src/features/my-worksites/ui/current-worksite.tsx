'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Permission, type IMyWorksite } from '@chantia/shared';
import { Alert, Button, ButtonLink, EmptyState, Skeleton } from '@/shared/ui';
import { usePermissionEverywhere } from '@/features/auth';
import { storedWorksiteId } from '../model/current-worksite';
import { useCurrentWorksite } from '../model/current-worksite-provider';

/**
 * What every page of the current worksite starts with: wait for it, explain
 * when there is none, then hand it to the page.
 *
 * A route composes it with another feature's screen — `(worksite) => <Team
 * worksiteId={worksite.id} />` — so the screen never learns where the choice
 * comes from.
 */
export function CurrentWorksite({ children }: { children: (worksite: IMyWorksite) => ReactNode }) {
  const t = useTranslations('currentWorksite');
  const { worksite, isPending, isMissing, isError, reset } = useCurrentWorksite();
  // A new worksite is the company's: whoever manages every worksite creates one — the API's rule, and the list's.
  const mayCreate = usePermissionEverywhere(Permission.WORKSITE_MANAGE);

  if (worksite) {
    return <>{children(worksite)}</>;
  }
  if (isMissing) {
    // Removed from its team, or the worksite was deleted: back to the list.
    return (
      <EmptyState
        title={t('missingTitle')}
        description={t('missingDescription')}
        action={<Button onClick={reset}>{t('backToMine')}</Button>}
      />
    );
  }
  if (isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  if (isPending) {
    return <Skeleton className="h-64 w-full rounded-2xl" />;
  }
  return (
    <EmptyState
      title={t('noneTitle')}
      description={t(mayCreate ? 'noneDescriptionCreate' : 'noneDescription')}
      action={
        mayCreate ? (
          <ButtonLink href="/settings/worksites#new" variant="primary">
            {t('create')}
          </ButtonLink>
        ) : undefined
      }
    />
  );
}

/**
 * `/worksites/:id` — the address every link to a worksite still uses (a
 * notification, a list row, an old bookmark): it makes that worksite the
 * current one and opens its home.
 */
export function OpenWorksite({ id }: { id: string }) {
  const { select } = useCurrentWorksite();
  const router = useRouter();
  useEffect(() => {
    // Anything but an id is a mistyped address: home, on the worksite as it was.
    const valid = storedWorksiteId(id);
    if (valid) {
      select(valid);
    }
    router.replace('/');
  }, [id, select, router]);
  return <Skeleton className="h-64 w-full rounded-2xl" />;
}
