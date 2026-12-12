'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Alert, Button, Card } from '@/shared/ui';
import { fetchMyAccounts } from '../api/auth.api';
import { useSession } from '../model/session-provider';
import { SlowAnswer } from './slow-answer';

/**
 * The companies one works for, to move this browser's session between them
 * (PR 2b). Shown only to a person with more than one: for everybody else,
 * there is nothing to choose. One company at a time on a device — switching
 * starts the page again there.
 */
export function CompanySwitcher() {
  const t = useTranslations('companySwitcher');
  const tRole = useTranslations('userRole');
  const tExternal = useTranslations('externals.roles');
  const { switchAccount } = useSession();
  const accounts = useQuery({ queryKey: ['auth', 'accounts'], queryFn: fetchMyAccounts });
  const [switching, setSwitching] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  if (!accounts.data || accounts.data.length < 2) {
    return null;
  }

  const choose = async (accountId: string) => {
    setFailed(false);
    setSwitching(accountId);
    try {
      await switchAccount(accountId);
    } catch {
      setFailed(true);
      setSwitching(null);
      // The list may have changed (an account deactivated meanwhile).
      void accounts.refetch();
    }
  };

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="font-semibold">{t('title')}</h2>
      {failed && <Alert tone="danger">{t('failed')}</Alert>}
      <SlowAnswer pending={switching !== null} />
      <ul className="flex flex-col gap-2">
        {accounts.data.map((account) => {
          const role = account.externalRole ? tExternal(account.externalRole) : tRole(account.role);
          return (
            <li key={account.accountId} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{account.organizationName}</span>
                <span className="text-sm text-fg-muted">{role}</span>
              </div>
              {account.current ? (
                <span className="text-sm text-fg-muted">{t('current')}</span>
              ) : (
                <Button
                  variant="secondary"
                  loading={switching === account.accountId}
                  disabled={switching !== null}
                  onClick={() => void choose(account.accountId)}
                >
                  {t('switch')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
