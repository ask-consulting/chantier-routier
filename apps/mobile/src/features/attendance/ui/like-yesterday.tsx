import { Locale } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';
import { likeYesterday } from '../model/like-yesterday';
import { useAttendanceQueue } from '../offline/queue-provider';
import type { KeptDay } from '../offline/storage';
import { useSourceDay } from '../queries';

/** « jeudi 4 », in the person's language: the source day, named in the question. */
function shortDay(date: string, locale: Locale): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === Locale.ARABIC ? 'ar-TN' : 'fr-FR', { weekday: 'long', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year!, month! - 1, day!)),
  );
}

/**
 * « Comme hier »: the last day someone was present on, taken again in one
 * gesture — asked first, with how many and which day. Only the empty rows are
 * filled: nobody tapped today, online or in the queue, is overwritten.
 * `today` null: the day could not be read (offline, never kept) — said so.
 */
export function LikeYesterday({ accountId, worksiteId, date, today }: { accountId: string; worksiteId: string; date: string; today: KeptDay | null }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const queue = useAttendanceQueue();
  const source = useSourceDay(accountId, worksiteId, date);
  const [asking, setAsking] = useState(false);

  if (!source.data) {
    return null;
  }
  const queued = new Set(queue.taps.filter((tap) => tap.worksiteId === worksiteId && tap.date === date).map((tap) => tap.workerId));
  const taps = likeYesterday(source.data, today, queued);
  if (taps.length === 0) {
    return null;
  }
  const day = shortDay(source.data.date, locale);
  const fill = () => {
    setAsking(false);
    queue.fillIn(taps.map((tap) => ({ worksiteId, date, workerId: tap.workerId, present: true, ...(tap.taskId ? { taskId: tap.taskId } : {}) })));
  };

  return asking ? (
    <View style={[styles.confirm, { borderColor: colors.borderStrong }]}>
      <AppText style={{ fontWeight: '600' }}>{t('likeYesterday.ask', { count: taps.length, day })}</AppText>
      <AppText variant="muted">{today ? t('likeYesterday.note') : t('likeYesterday.unknownDay', { day })}</AppText>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button style={{ flex: 1 }} onPress={() => setAsking(false)}>
          {t('likeYesterday.no')}
        </Button>
        <Button variant="primary" style={{ flex: 1 }} onPress={fill}>
          {t('likeYesterday.yes')}
        </Button>
      </View>
    </View>
  ) : (
    <Button onPress={() => setAsking(true)}>{t('likeYesterday.button', { day })}</Button>
  );
}

const styles = StyleSheet.create({
  confirm: { gap: space.md, padding: space.md, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
});
