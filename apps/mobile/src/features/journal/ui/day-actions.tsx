import { JOURNAL_REASON_MAX, JOURNAL_WEATHER_LABELS, JournalWeather, saysSomething, type IJournalDay } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip } from '@/shared/ui/kit';
import { putJournalWeather, withdrawJournalEntry } from '../api';
import { weatherError, withdrawError } from '../model/day-errors';

const WEATHERS = Object.values(JournalWeather);

/**
 * The day's weather, set online by one who writes, against the version read
 * with the page: changed meanwhile, nothing is overwritten — the page is read
 * again and it is said. A day lost to bad weather says why.
 */
export function WeatherForm({ worksiteId, day, onSaved, onRefused }: { worksiteId: string; day: IJournalDay; onSaved: (next: IJournalDay) => void; onRefused: (reason: string) => void }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const [weather, setWeather] = useState<JournalWeather | null>(day.weather);
  const [bad, setBad] = useState(day.badWeatherDay);
  const [reason, setReason] = useState(day.badWeatherReason ?? '');
  const [busy, setBusy] = useState(false);
  const ready = !busy && (!bad || saysSomething(reason));

  async function save() {
    setBusy(true);
    try {
      onSaved(await putJournalWeather(worksiteId, day.date, { weather, badWeatherDay: bad, badWeatherReason: bad ? reason.trim() : null, version: day.version }));
    } catch (error) {
      // The page changed under us, or the day closed: read again — said by the page, which outlives this form.
      onRefused(weatherError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('journal.weatherSet')}</AppText>
      <View style={styles.wrap}>
        <Chip on={weather === null} label={t('journal.noWeather')} onPress={() => setWeather(null)} />
        {WEATHERS.map((one) => (
          <Chip key={one} on={weather === one} label={JOURNAL_WEATHER_LABELS[one][locale]} onPress={() => setWeather(one)} />
        ))}
      </View>
      <Chip on={bad} label={t('journal.badWeatherDayChoice')} onPress={() => setBad((now) => !now)} />
      {bad && (
        <TextInput
          accessibilityLabel={t('journal.badWeatherReason')}
          placeholder={t('journal.badWeatherReason')}
          placeholderTextColor={colors.fgMuted}
          value={reason}
          onChangeText={(value) => setReason(value.slice(0, JOURNAL_REASON_MAX))}
          multiline
          style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
        />
      )}
      <Button variant="primary" onPress={() => void save()} disabled={!ready}>
        {t('journal.saveWeather')}
      </Button>
    </Card>
  );
}

/**
 * Withdrawing a note, online, with a reason that says something: never
 * deleted — still shown, struck out. Met as already withdrawn (an answer lost,
 * sent again): what was asked is done.
 */
export function WithdrawEntry({ entryId, onDone }: { entryId: string; onDone: (refused: string | null) => void }) {
  const { t } = useI18n();
  const colors = useColors();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function withdraw() {
    setBusy(true);
    try {
      await withdrawJournalEntry(entryId, { reason: reason.trim() });
      onDone(null);
    } catch (error) {
      // Refused or not, the page is read again: it says what the note is now.
      onDone(withdrawError(error));
    } finally {
      setBusy(false);
    }
  }

  if (!asking) {
    return <Button onPress={() => setAsking(true)}>{t('journal.withdraw')}</Button>;
  }
  return (
    <View style={{ gap: space.sm }}>
      <TextInput
        accessibilityLabel={t('journal.withdrawReason')}
        placeholder={t('journal.withdrawReason')}
        placeholderTextColor={colors.fgMuted}
        value={reason}
        onChangeText={(value) => setReason(value.slice(0, JOURNAL_REASON_MAX))}
        multiline
        style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
      />
      <View style={styles.wrap}>
        <Button variant="primary" onPress={() => void withdraw()} disabled={busy || !saysSomething(reason)}>
          {t('journal.confirmWithdraw')}
        </Button>
        <Button onPress={() => setAsking(false)} disabled={busy}>
          {t('journal.keepNote')}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, minHeight: 64, textAlignVertical: 'top' },
});
