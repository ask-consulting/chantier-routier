'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ButtonLink } from '@/shared/ui';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useBalances } from '../api/reimbursements.queries';

const SCREEN = '/settings/reimbursements';

/**
 * From the pay to « À rembourser » (docs/21, step E). For the month, a link to
 * the list; for a worker's statement, to what the company owes that person —
 * found by the account linked to the worker, shown only when something is owed.
 */
export function OwedLink({ workerId }: { workerId: string | null }) {
  const t = useTranslations('reimbursements');
  const locale = useLocale() as Locale;
  const balances = useBalances(workerId !== null);
  if (workerId === null) {
    return (
      <ButtonLink href={SCREEN} variant="ghost" size="sm">
        {t('fromPayroll')}
      </ButtonLink>
    );
  }
  const person = balances.data?.balances.find((one) => one.workerId === workerId);
  if (!person || person.owed === 0) {
    return null;
  }
  return (
    <ButtonLink href={`${SCREEN}?${new URLSearchParams({ person: person.userId }).toString()}`} variant="ghost" size="sm">
      {t(person.owed > 0 ? 'owedFromPayroll' : 'overpaidFromPayroll', { amount: formatAmount(Math.abs(person.owed), locale, 3) })}
    </ButtonLink>
  );
}
