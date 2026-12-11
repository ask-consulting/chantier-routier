'use client';

import { useLocale, useTranslations } from 'next-intl';
import { contractualEndDateOf, daysPastContractualEnd, expectedLatePenaltyOf, Permission } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useWorksiteContract, useWorksiteContractAmounts } from '../api/contract.queries';
import { contractKeys } from '../api/contract.api';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';

/**
 * The late penalties expected (docs/28), under the worksite's forecast end:
 * how many days past the market's last day it is forecast to end — then,
 * only with `budget:read` on the worksite, what that would cost: the days
 * times the sheet's penalty a day, capped by its cap. An estimate, never what
 * is due; every figure is shared's, nothing is rounded here.
 * Nothing without `contract:read`, without the order to start, without a
 * forecast end, or when the work ends in time.
 */
export function ExpectedLatePenalty({ worksiteId, forecastEnd }: { worksiteId: string; forecastEnd: string | null }) {
  const sees = usePermission(Permission.CONTRACT_READ, worksiteId);
  return sees && forecastEnd !== null ? <Penalty worksiteId={worksiteId} forecastEnd={forecastEnd} /> : null;
}

function Penalty({ worksiteId, forecastEnd }: { worksiteId: string; forecastEnd: string }) {
  const t = useTranslations('contract.latePenalty');
  const seesMoney = usePermission(Permission.BUDGET_READ, worksiteId);
  // budget:read taken away while open: the amounts leave the cache at once, the card with them (as the phone, #708).
  useForgetWhenDenied(contractKeys.amounts(worksiteId), seesMoney);
  const sheet = useWorksiteContract(worksiteId).data;
  const days = sheet ? daysPastContractualEnd(contractualEndDateOf(sheet.orderToStartDate, sheet.durationDays), forecastEnd) : null;
  if (!sheet || days === null) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium text-danger">{t('days', { count: days })}</p>
      {/* Not mounted without budget:read on the worksite: the amounts are never asked for. */}
      {seesMoney && <Money worksiteId={worksiteId} days={days} />}
    </div>
  );
}

/** The sheet's own penalty a day and cap, as the API worked them out: never worked out again here. */
function Money({ worksiteId, days }: { worksiteId: string; days: number }) {
  const t = useTranslations('contract.latePenalty');
  const locale = useLocale() as Locale;
  const amounts = useWorksiteContractAmounts(worksiteId, true);
  if (amounts.isPending) {
    return null;
  }
  if (amounts.isError) {
    return <p className="text-fg-muted">{t('loadError')}</p>;
  }
  const penalty = expectedLatePenaltyOf(days, amounts.data?.penaltyPerDay ?? null, amounts.data?.penaltyCap ?? null);
  if (penalty === null) {
    return <p className="text-fg-muted">{t('notWorkedOut')}</p>;
  }
  const amount = formatAmount(penalty.amount, locale);
  return (
    <>
      <p className="font-medium">{t(penalty.capped ? 'amountCapped' : 'amount', { amount })}</p>
      <p className="text-xs text-fg-muted">{t('estimate')}</p>
    </>
  );
}
