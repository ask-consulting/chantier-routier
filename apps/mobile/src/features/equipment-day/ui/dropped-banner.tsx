import { useI18n } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { limitsSaid } from '../model/entry';
import { useEquipmentDayQueue } from '../offline/queue-provider';

/** Machines' day logs given up past seven days: hours the worksite's cost will not hold. */
export function DroppedEquipmentLogsBanner() {
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useEquipmentDayQueue();
  if (dropped === 0) {
    return null;
  }
  return <GivenUpBanner message={t('equipmentDay.dropped', { ...limitsSaid(), count: dropped })} understood={t('equipmentDay.understood')} onAcknowledge={acknowledgeDropped} />;
}
