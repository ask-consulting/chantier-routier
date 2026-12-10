import { useI18n } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { useExpenseQueue } from '../offline/queue-provider';

/** Expenses given up past seven days: said above every screen until read, as the receptions' are. */
export function DroppedExpensesBanner() {
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useExpenseQueue();
  if (dropped === 0) {
    return null;
  }
  return <GivenUpBanner message={t('expense.dropped', { count: dropped })} understood={t('expense.understood')} onAcknowledge={acknowledgeDropped} />;
}
