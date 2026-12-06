import { useI18n } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { useAttendanceQueue } from '../offline/queue-provider';

/** Roll-call taps given up past seven days: days the workers may not be paid for. */
export function DroppedTapsBanner() {
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useAttendanceQueue();
  if (dropped === 0) {
    return null;
  }
  return <GivenUpBanner message={t('attendance.dropped', { count: dropped })} understood={t('attendance.understood')} onAcknowledge={acknowledgeDropped} />;
}
