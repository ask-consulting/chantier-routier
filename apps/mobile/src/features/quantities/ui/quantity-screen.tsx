import { formatPk, Permission, type IQuantityEntry } from '@chantia/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { worksiteKeys } from '@/features/worksites/api';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { fetchRecentQuantities, fetchTaskItems, quantityKeys, recordQuantity, type TaskItem } from '../api';
import { dayBefore, entryOf, quantityError, type QuantityForm } from '../model/quantity';

const EMPTY = { quantity: '', pkStart: '', pkEnd: '', note: '' };

/**
 * The quantity done today on one of a task's items, with its stretch of road
 * (docs/02 §3.3) — online for now: kept on the phone once the API takes a
 * key for it. Quantities only, never a price.
 */
export function QuantityScreen({ worksiteId, taskId, taskLabel }: { worksiteId: string; taskId: string; taskLabel: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const online = useOnline();
  const records = usePermission(Permission.QUANTITY_RECORD, worksiteId);
  const items = useQuery({
    queryKey: quantityKeys.items(accountId, taskId),
    queryFn: () => fetchTaskItems(taskId),
    enabled: Boolean(accountId) && records,
    networkMode: 'online',
    gcTime: 60_000,
  });
  const [chosen, setChosen] = useState<string | null>(null);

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
  const item = items.data.find((one) => one.id === chosen) ?? (items.data.length === 1 ? items.data[0] : undefined);
  return (
    <Screen>
      <AppText variant="title">{taskLabel}</AppText>
      {items.data.length === 0 ? (
        <AppText variant="muted">{t('quantities.noItem')}</AppText>
      ) : (
        <Card style={styles.card}>
          <AppText variant="muted">{t('quantities.item')}</AppText>
          <View style={styles.row}>
            {items.data.map((one) => (
              <Chip key={one.id} on={one.id === item?.id} label={`${one.number} · ${one.label}`} onPress={() => setChosen(one.id)} />
            ))}
          </View>
          {item && <Planned item={item} />}
        </Card>
      )}
      {item && <Entry key={item.id} worksiteId={worksiteId} taskId={taskId} item={item} online={online} />}
      <Today worksiteId={worksiteId} taskId={taskId} items={items.data} />
    </Screen>
  );
}

/** What is planned on the item, what is done, what is left — in its unit. */
function Planned({ item }: { item: TaskItem }) {
  const { t } = useI18n();
  const left = Math.max(0, item.plannedQuantity - item.done);
  return (
    <View style={{ gap: 2 }}>
      <AppText>
        {t('quantities.planned', { planned: formatQuantity(item.plannedQuantity), done: formatQuantity(item.done), left: formatQuantity(left), unit: item.unit })}
      </AppText>
      {item.plannedPkStartM !== null && item.plannedPkEndM !== null && (
        <AppText variant="small">{t('quantities.plannedStretch', { start: formatPk(item.plannedPkStartM), end: formatPk(item.plannedPkEndM) })}</AppText>
      )}
    </View>
  );
}

function Entry({ worksiteId, taskId, item, online }: { worksiteId: string; taskId: string; item: TaskItem; online: boolean }) {
  const { t } = useI18n();
  const colors = useColors();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const queryClient = useQueryClient();
  // The site's days as the screen opened: what a chip means does not change under the finger.
  const [[today, yesterday]] = useState(() => [siteDay(), dayBefore(siteDay())] as const);
  const [form, setForm] = useState<QuantityForm>({ doneOn: today, ...EMPTY });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ key: string; error: boolean } | null>(null);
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
      await recordQuantity(item.id, checked.entry);
      setForm({ doneOn: form.doneOn, ...EMPTY });
      setSaid({ key: 'quantities.saved', error: false });
    } catch (error) {
      setSaid({ key: `quantities.errors.${quantityError(error)}`, error: true });
    } finally {
      setBusy(false);
      // Read again in every case: what is done, the task's progress, today's list.
      void queryClient.invalidateQueries({ queryKey: quantityKeys.items(accountId, taskId) });
      void queryClient.invalidateQueries({ queryKey: quantityKeys.recent(accountId, worksiteId, taskId) });
      void queryClient.invalidateQueries({ queryKey: worksiteKeys.plan(accountId, worksiteId) });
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
          <AppText style={said.error ? { color: colors.danger } : undefined}>{t(said.key)}</AppText>
        </View>
      )}
      {!online && <AppText variant="muted">{t('quantities.offlineSend')}</AppText>}
      <Button variant="primary" onPress={() => void send()} disabled={busy || !online}>
        {t('quantities.record')}
      </Button>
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
  const numberOf = (entry: IQuantityEntry) => items.find((item) => item.id === entry.taskContractItemId)?.number ?? '';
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
