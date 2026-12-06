import { useI18n } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { useJournalQueue } from '../offline/queue-provider';

/** Journal notes given up past seven days: what the site's record will not hold. */
export function DroppedNotesBanner() {
  const { t } = useI18n();
  const { dropped, acknowledgeDropped } = useJournalQueue();
  if (dropped === 0) {
    return null;
  }
  return <GivenUpBanner message={t('journal.dropped', { count: dropped })} understood={t('journal.understood')} onAcknowledge={acknowledgeDropped} />;
}
