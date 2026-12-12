'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert } from '@/shared/ui';
import { OTHER_ACCOUNT, OTHER_ACCOUNT_UNSURE } from '../model/account-tabs';

/**
 * Why this tab started again: the browser is now on another account. Read once
 * from the address, then taken off it — a reload does not say it again — and
 * gone with the first page opened after.
 */
export function OtherAccountNotice() {
  const t = useTranslations('session');
  const pathname = usePathname();
  const [said, setSaid] = useState<{ on: string; unsure: boolean } | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const notice = url.searchParams.get('notice');
    if (notice === OTHER_ACCOUNT || notice === OTHER_ACCOUNT_UNSURE) {
      // The address is only known in the browser: read once it is there.
      setSaid({ on: url.pathname, unsure: notice === OTHER_ACCOUNT_UNSURE });
      url.searchParams.delete('notice');
      window.history.replaceState(window.history.state, '', url);
    }
  }, []);
  return said !== null && said.on === pathname ? (
    <Alert tone="signal" className="mb-4">
      {t(said.unsure ? 'otherAccountUnsure' : 'otherAccount')}
    </Alert>
  ) : null;
}
