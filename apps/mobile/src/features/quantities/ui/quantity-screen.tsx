import { formatPk, Permission, type IQuantityEntry } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { useKeptWords } from '@/shared/offline/not-kept';
import { leftToRight } from '@/shared/i18n/isolate';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { RightsPending } from '@/features/session/rights-pending';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { fetchRecentQuantities, fetchTaskItems, quantityKeys, type TaskItem } from '../api';
import { byChapter, dayBefore, entryOf, type ChapterGroup, type QuantityForm } from '../model/quantity';
import { useQuantityQueue } from '../offline/queue-provider';
import { keepItems, readItems } from '../offline/storage';

const EMPTY = { quantity: '', pkStart: '', pkEnd: '', note: '' };

/**
 * The quantity done today on one of a task's items, with its stretch of road
 * (docs/02 §3.3) — online or not: every entry is kept on the phone under its
 * key and sent from there, recorded once by the API however many times it
 * leaves. The items are kept as read, to enter without network. Quantities
 * only, never a price.
 */
export function QuantityScreen({ worksiteId, taskId, taskLabel }: { worksiteId: string; taskId: string; taskLabel: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const online = useOnline();
  const access = useAccessKnown();
  const records = usePermission(Permission.QUANTITY_RECORD, worksiteId);
  const items = useQuery({
    queryKey: quantityKeys.items(accountId, taskId),
    queryFn: (): Promise<Read<TaskItem[]>> =>
      fromApiOrPhone(
        () => fetchTaskItems(taskId),
        (read) => keepItems(accountId, worksiteId, taskId, read),
        (read) => read,
        () => readItems(accountId, worksiteId, taskId),
      ),
    enabled: Boolean(accountId) && records,
    networkMode: 'always',
    gcTime: 60_000,
  });
  const [chosen, setChosen] = useState<string | null>(null);

  if (access.state !== 'known') {
    return (
      <Screen>
        <RightsPending access={access} loading="quantities.loading" failed="quantities.failed" />
      </Screen>
    );
  }
  if (!records) {
    return (
      <Screen>
        <AppText variant="muted">{t('quantities.notAllowed')}</AppText>
      </Screen>
    );
  }
  if (!items.data) {
    return (
      <Screen>
        <AppText variant="title">{taskLabel}</AppText>
        {!online ? (
          <AppText variant="muted">{t('quantities.offline')}</AppText>
        ) : items.isError ? (
          <>
            <AppText variant="muted">{t('quantities.failed')}</AppText>
            <Button onPress={() => void items.refetch()}>{t('worksites.retry')}</Button>
          </>
        ) : (
          <AppText variant="muted">{t('quantities.loading')}</AppText>
        )}
      </Screen>
    );
  }
  const { value: list, keptAt } = items.data;
  const item = list.find((one) => one.id === chosen) ?? (list.length === 1 ? list[0] : undefined);
  return (
    <Screen edges={['bottom']}>
      <AppText variant="title">{taskLabel}</AppText>
      {keptAt !== null && <KeptOn at={keptAt} />}
      <Waiting taskId={taskId} />
      {list.length === 0 ? (
        <AppText variant="muted">{t('quantities.noItem')}</AppText>
      ) : (
        <Card style={styles.card}>
          <AppText variant="muted">{t('quantities.item')}</AppText>
          {byChapter(list).map((group, index, groups) => (
            <View key={group.section?.id ?? 'none'} style={{ gap: space.xs }}>
              {/* Headed only when there are chapters: without any, the list stays as it was. */}
              {(group.section !== null || groups.length > 1) && <ChapterHeading section={group.section} first={index === 0} />}
              <View style={styles.row}>
                {group.items.map((one) => (
                  <Chip key={one.id} on={one.id === item?.id} label={one.ownMeasure ? t('quantities.ownMeasure') : `${one.number} · ${one.label}`} onPress={() => setChosen(one.id)} />
                ))}
              </View>
            </View>
          ))}
          {item && <Planned item={item} />}
        </Card>
      )}
      {item && <Entry key={item.id} worksiteId={worksiteId} taskId={taskId} taskLabel={taskLabel} item={item} />}
      {online && <Today worksiteId={worksiteId} taskId={taskId} items={list} />}
    </Screen>
  );
}

/** A chapter's number and name, as the schedule gives them — the name alone without a number. */
function ChapterHeading({ section, first }: { section: ChapterGroup<TaskItem>['section']; first: boolean }) {
  const { t } = useI18n();
  const name = section === null ? t('quantities.noChapter') : section.number === null ? section.label : `${section.number} · ${section.label}`;
  return (
    // Read as a heading; its label without the isolates, which are for the eye only.
    <View accessible accessibilityRole="header" accessibilityLabel={name} style={{ marginTop: first ? 0 : space.sm }}>
      <AppText style={{ fontWeight: '600' }}>{section === null ? name : `\u2068${name}\u2069`}</AppText>
    </View>
  );
}

/** What is planned on the item, what is done, what is left — in its unit. */
function Planned({ item }: { item: TaskItem }) {
  const { t } = useI18n();
  const left = Math.max(0, item.plannedQuantity - item.done);
  return (
    <View style={{ gap: 2 }}>
      <AppText>
        {t('quantities.planned', { planned: leftToRight(`${formatQuantity(item.plannedQuantity)} ${item.unit}`), done: leftToRight(`${formatQuantity(item.done)} ${item.unit}`), left: leftToRight(`${formatQuantity(left)} ${item.unit}`) })}
      </AppText>
      {item.plannedPkStartM !== null && item.plannedPkEndM !== null && (
        <AppText variant="small">{t('quantities.plannedStretch', { start: formatPk(item.plannedPkStartM), end: formatPk(item.plannedPkEndM) })}</AppText>
      )}
    </View>
  );
}

/** Read offline: the items as last read on the phone, and when. */
function KeptOn({ at }: { at: number }) {
  const { t, locale } = useI18n();
  const iso = new Date(at).toISOString();
  return <AppText variant="muted">{t('quantities.keptOn', { day: formatDay(siteDay(new Date(at)), locale), time: siteTime(iso, locale) })}</AppText>;
}

function Entry({ worksiteId, taskId, taskLabel, item }: { worksiteId: string; taskId: string; taskLabel: string; item: TaskItem }) {
  const { t } = useI18n();
  const colors = useColors();
  const queue = useQuantityQueue();
  // The site's days as the screen opened: what a chip means does not change under the finger.
  const [[today, yesterday]] = useState(() => [siteDay(), dayBefore(siteDay())] as const);
  const [form, setForm] = useState<QuantityForm>({ doneOn: today, ...EMPTY });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ key: string; error: boolean } | null>(null);
  const words = useKeptWords('quantities');
  const set = (field: keyof QuantityForm) => (value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setSaid(null);
  };
  const field = [styles.field, { color: colors.fg, borderColor: colors.border }];

  async function send() {
    const checked = entryOf(form);
    if ('problem' in checked) {
      setSaid({ key: `quantities.problems.${checked.problem}`, error: true });
      return;
    }
    setBusy(true);
    try {
      // Its key made now, once: however many times it leaves, the API records it once.
      const { doneOn, quantity, pkStartM, pkEndM, note } = checked.entry;
      await queue.record({
        key: randomUUID(),
        worksiteId,
        taskId,
        taskLabel,
        shareId: item.id,
        itemNumber: item.number,
        ...(item.ownMeasure ? { ownMeasure: true as const } : {}),
        unit: item.unit,
        doneOn,
        quantity,
        pkStartM: pkStartM ?? null,
        pkEndM: pkEndM ?? null,
        note: note ?? null,
      });
      setForm({ doneOn: form.doneOn, ...EMPTY });
      setSaid({ key: 'quantities.kept', error: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Chip on={form.doneOn === today} label={t('quantities.today')} onPress={() => set('doneOn')(today)} />
        <Chip on={form.doneOn === yesterday} label={t('quantities.yesterday')} onPress={() => set('doneOn')(yesterday)} />
      </View>
      <View style={[styles.row, { flexWrap: 'nowrap' }]}>
        <TextInput
          value={form.quantity}
          onChangeText={set('quantity')}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={colors.fgSubtle}
          accessibilityLabel={t('quantities.quantityOf', { unit: item.unit })}
          style={[...field, { flex: 1 }]}
        />
        <AppText variant="muted">{item.unit}</AppText>
      </View>
      <AppText variant="muted">{t('quantities.stretch')}</AppText>
      {/* « 1+200 » reads the same way in Arabic: the stretch stays left to right. */}
      <View style={[styles.row, { flexWrap: 'nowrap', direction: 'ltr' }]}>
        <TextInput value={form.pkStart} onChangeText={set('pkStart')} placeholder="1+200" placeholderTextColor={colors.fgSubtle} accessibilityLabel={t('quantities.pkStart')} style={[...field, { flex: 1 }]} />
        <AppText variant="muted">→</AppText>
        <TextInput value={form.pkEnd} onChangeText={set('pkEnd')} placeholder="1+650" placeholderTextColor={colors.fgSubtle} accessibilityLabel={t('quantities.pkEnd')} style={[...field, { flex: 1 }]} />
      </View>
      <TextInput value={form.note} onChangeText={set('note')} placeholder={t('quantities.note')} placeholderTextColor={colors.fgSubtle} accessibilityLabel={t('quantities.note')} style={field} />
      {said && (
        <View accessibilityRole={said.error ? 'alert' : undefined}>
          <AppText style={said.error ? { color: colors.danger } : undefined}>{t(said.error ? said.key : words(said.key))}</AppText>
        </View>
      )}
      <Button variant="primary" onPress={() => void send()} disabled={busy}>
        {t('quantities.record')}
      </Button>
    </Card>
  );
}

/** This task's entries still on the phone: waiting to leave, or refused — and those given up for age. */
function Waiting({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const colors = useColors();
  const { entries, dropped, acknowledgeDropped, discard } = useQuantityQueue();
  const here = entries.filter((entry) => entry.taskId === taskId);
  if (here.length === 0 && dropped === 0) {
    return null;
  }
  return (
    <Card style={styles.card}>
      {dropped > 0 && (
        <>
          <AppText>{t('quantities.dropped', { count: dropped })}</AppText>
          <Button onPress={acknowledgeDropped}>{t('quantities.understood')}</Button>
        </>
      )}
      {here.length > 0 && <AppText variant="title">{t('quantities.waiting', { count: here.length })}</AppText>}
      {here.map((entry) => (
        <View key={entry.key} style={{ gap: 4 }}>
          <AppText>
            {`${entry.ownMeasure ? t('quantities.ownMeasure') : entry.itemNumber} · ${leftToRight(`${formatQuantity(entry.quantity)} ${entry.unit}`)}`}
            {entry.pkStartM !== null && entry.pkEndM !== null ? ` · ${formatPk(entry.pkStartM)} → ${formatPk(entry.pkEndM)}` : ''}
          </AppText>
          <AppText variant="small" style={entry.refused ? { color: colors.danger } : undefined}>
            {t(entry.refused ? `quantities.errors.${entry.refused}` : 'quantities.notYetSent')}
          </AppText>
          {entry.refused && <Button onPress={() => discard(entry.key)}>{t('quantities.discard')}</Button>}
        </View>
      ))}
    </Card>
  );
}

/** What was entered on this task today: seen before it is entered twice. */
function Today({ worksiteId, taskId, items }: { worksiteId: string; taskId: string; items: readonly TaskItem[] }) {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const recent = useQuery({
    queryKey: quantityKeys.recent(accountId, worksiteId, taskId),
    queryFn: () => fetchRecentQuantities(worksiteId, taskId),
    enabled: Boolean(accountId),
    networkMode: 'online',
    gcTime: 60_000,
  });
  const today = siteDay();
  const entries = (recent.data ?? []).filter((entry) => entry.doneOn === today);
  if (entries.length === 0) {
    return null;
  }
  const numberOf = (entry: IQuantityEntry) => {
    const item = items.find((one) => one.id === entry.taskContractItemId);
    return item?.ownMeasure ? t('quantities.ownMeasure') : (item?.number ?? '');
  };
  const unitOf = (entry: IQuantityEntry) => items.find((item) => item.id === entry.taskContractItemId)?.unit ?? '';
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('quantities.enteredToday', { count: entries.length })}</AppText>
      {entries.map((entry) => (
        <AppText key={entry.id}>
          {`${numberOf(entry)} · ${formatQuantity(entry.quantity)} ${unitOf(entry)}`}
          {entry.pkStartM !== null && entry.pkEndM !== null ? ` · ${formatPk(entry.pkStartM)} → ${formatPk(entry.pkEndM)}` : ''}
        </AppText>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm, fontSize: 16, textAlign: 'auto', minHeight: 44 },
});
