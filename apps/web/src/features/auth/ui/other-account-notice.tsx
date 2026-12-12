'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert } from '@/shared/ui';
import { OTHER_ACCOUNT } from '../model/account-tabs';

/**
 * Why this tab started again: the browser is now on another account. Read once
 * from the address, then taken off it — a reload does not say it again — and
 * gone with the first page opened after.
 */
export function OtherAccountNotice() {
  const t = useTranslations('session');
  const pathname = usePathname();
  const [saidOn, setSaidOn] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('notice') === OTHER_ACCOUNT) {
      // The address is only known in the browser: read once it is there.
      setSaidOn(url.pathname);
      url.searchParams.delete('notice');
      window.history.replaceState(window.history.state, '', url);
    }
  }, []);
  return saidOn !== null && saidOn === pathname ? (
    <Alert tone="signal" className="mb-4">
      {t('otherAccount')}
    </Alert>
  ) : null;
}
