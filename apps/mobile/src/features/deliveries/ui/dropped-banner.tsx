import { useI18n } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { useDeliveryQueue } from '../offline/queue-provider';

/** Receptions given up past seven days: a lost proof of delivery. */
export function DroppedReceptionsBanner() {
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useDeliveryQueue();
  if (dropped === 0) {
    return null;
  }
  return <GivenUpBanner message={t('deliveries.dropped', { count: dropped })} understood={t('deliveries.understood')} onAcknowledge={acknowledgeDropped} />;
}
