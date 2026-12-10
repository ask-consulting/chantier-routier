import { CONTROL_RESULT_LABELS, EXPENSE_TYPE_LABELS, JOURNAL_ENTRY_KIND_LABELS, type ControlResult, type ExpenseType, type JournalEntryKind } from '@chantia/shared';
import { router, type Href } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, I18nManager, Pressable, StyleSheet, View } from 'react-native';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useWorksites } from '@/features/worksites/queries';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { leftToRight } from '@/shared/i18n/isolate';
import { usePendingRows, type PendingRow } from '@/shared/offline/pending-rows';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';

type T = (key: string, values?: Record<string, string | number>) => string;

/** A name inside a sentence shown: isolated, so a Latin name keeps its place in an Arabic one. Never in what is read aloud. */
const isolated = (name: string) => `\u2068${name}\u2069`;

/** A row's detail, its codes said in the language: a kind of expense, of note, a control's result, a day. */
function detailOf(row: PendingRow, t: T, locale: 'fr' | 'ar', shown: boolean): string {
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(row.detail.values)) {
    const said =
      name === 'type'
        ? EXPENSE_TYPE_LABELS[value as ExpenseType][locale]
        : name === 'kind'
          ? JOURNAL_ENTRY_KIND_LABELS[value as JournalEntryKind][locale]
          : name === 'result'
            ? CONTROL_RESULT_LABELS[value as ControlResult][locale]
            : name === 'day'
              ? formatDay(String(value), locale)
              : name === 'presence'
                ? t(`pending.presence.${String(value)}`)
                : name === 'unit'
                  ? t(`units.${String(value)}`)
                  : value;
    values[name] = shown && typeof said === 'string' && ['label', 'task', 'supplier', 'order', 'worker', 'material', 'machine'].includes(name) ? isolated(said) : said;
  }
  // A quantity with its unit, one amount: a material's unit said in the language, the schedule's as written —
  // isolated left to right when shown, so Arabic never turns it round.
  const { quantity, count, unit, unitAsWritten } = row.detail.values;
  if (quantity !== undefined) {
    const counted = unit !== undefined ? t(`unitsCounted.${String(unit)}`, { count: Number(count) }) : String(unitAsWritten ?? '');
    const amount = `${quantity} ${counted}`.trim();
    values.amount = shown ? leftToRight(amount) : amount;
  }
  return t(row.detail.key, values);
}

function stateOf(row: PendingRow, t: T, locale: 'fr' | 'ar'): string {
  switch (row.state.kind) {
    case 'refused':
      return t('pending.state.refused', { reason: t(row.state.reason) });
    case 'photoLost':
      return t('pending.state.photoLost');
    case 'later':
      return t('pending.state.later', { time: siteTime(new Date(row.state.at).toISOString(), locale) });
    default:
      return t('pending.state.waiting');
  }
}

function Row({ row, worksiteName }: { row: PendingRow; worksiteName: string | null }) {
  const colors = useColors();
  const { t, locale } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const what = t(row.what);
  const question = useRef<ComponentRef<typeof View>>(null);
  // Asked in the row, not in a window: said aloud, and the reader's focus taken to it.
  useEffect(() => {
    if (!confirming) {
      return;
    }
    AccessibilityInfo.announceForAccessibility(t('pending.confirm', { what }));
    if (question.current) {
      AccessibilityInfo.sendAccessibilityEvent(question.current, 'focus');
    }
  }, [confirming, t, what]);
  const where = worksiteName ?? t('pending.someWorksite');
  const state = stateOf(row, t, locale);
  const trouble = row.state.kind === 'refused' || row.state.kind === 'photoLost';
  const named = `${what}, ${detailOf(row, t, locale, false)}`;
  return (
    <Card style={{ padding: space.md, gap: space.sm }}>
      {/* Read in one go — a sibling of the buttons, never their parent: on iOS a grouped parent hides them. */}
      {/* Polite: a state that changes after the announcement is said too (Android). */}
      <View accessible accessibilityLabel={`${named}, ${where}, ${state}`} accessibilityLiveRegion="polite" style={{ gap: 2 }}>
        <AppText style={{ fontWeight: '700' }}>{what}</AppText>
        <AppText>{detailOf(row, t, locale, true)}</AppText>
        <AppText variant="muted">{worksiteName ? isolated(worksiteName) : where}</AppText>
        <AppText style={trouble ? { color: colors.danger } : undefined}>{state}</AppText>
      </View>
      {confirming ? (
        <View accessibilityRole="alert" style={{ gap: space.sm, padding: space.md, borderRadius: radius.control, backgroundColor: colors.dangerSubtle }}>
          <View ref={question} accessible>
            <AppText style={{ color: colors.dangerOnSubtle }}>{t('pending.confirm', { what })}</AppText>
          </View>
          <View style={styles.actions}>
            <Button style={{ flex: 1 }} onPress={() => setConfirming(false)}>
              {t('pending.keep')}
            </Button>
            <Button variant="primary" style={{ flex: 1 }} accessibilityLabel={t('pending.discardNamed', { name: named })} onPress={() => row.discard?.()}>
              {t('pending.discard')}
            </Button>
          </View>
        </View>
      ) : (
        <View style={styles.actions}>
          {row.retryNow && (
            <Button accessibilityLabel={t('pending.retryNamed', { name: named })} onPress={() => row.retryNow?.()}>
              {t('pending.retry')}
            </Button>
          )}
          {row.discard && (
            <Button accessibilityLabel={t('pending.discardNamed', { name: named })} onPress={() => setConfirming(true)}>
              {t('pending.discard')}
            </Button>
          )}
          {trouble && row.openHref && (
            <Pressable accessibilityRole="link" accessibilityLabel={t('pending.openNamed', { name: named })} onPress={() => router.push(row.openHref as Href)} style={styles.open}>
              <AppText>{t('pending.open')}</AppText>
              {/* Points forward in the reading direction: flipped right to left. */}
              <ChevronRight size={18} color={colors.fgMuted} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
            </Pressable>
          )}
        </View>
      )}
    </Card>
  );
}

/**
 * « Envois en attente » (docs/23): what the phone has not sent yet, every queue
 * in one list, the oldest first — why it waits, and what can be done about it.
 */
export function PendingScreen() {
  const { t } = useI18n();
  const { user } = useSession();
  const rows = usePendingRows();
  const worksites = useWorksites(user?.id ?? '');
  const names = new Map((worksites.data?.value ?? []).map((one) => [one.id, one.name]));
  // A row sent while the screen is open: said, for one who does not see it leave.
  const before = useRef(rows.length);
  useEffect(() => {
    if (rows.length < before.current) {
      AccessibilityInfo.announceForAccessibility(rows.length === 0 ? t('pending.leftNone') : t('pending.left', { count: rows.length }));
    }
    before.current = rows.length;
  }, [rows.length, t]);
  return (
    <Screen>
      {rows.length === 0 ? (
        <AppText variant="muted">{t('pending.none')}</AppText>
      ) : (
        rows.map((row) => <Row key={`${row.source}:${row.key}`} row={row} worksiteName={names.get(row.worksiteId) ?? null} />)
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  open: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.sm },
});
