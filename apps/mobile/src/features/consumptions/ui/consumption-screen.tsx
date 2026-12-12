import { Permission, type IMaterialConsumption } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, TextInput, View } from 'react-native';
import { siteDay } from '@/features/attendance/model/attendance';
import { amountOf, formatQuantity } from '@/features/deliveries/model/delivery';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { RightsPending } from '@/features/session/rights-pending';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords } from '@/shared/offline/not-kept';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { consumptionKeys, fetchChoices, fetchLines } from '../api';
import { daysOffered, materialName, quantityOf, type MaterialChoice } from '../model/consumption';
import { useConsumptionQueue } from '../offline/queue-provider';
import { keepChoices, readChoices } from '../offline/storage';

/** A name in a sentence shown: isolated, so a Latin name keeps its place in an Arabic one. */
const isolated = (name: string) => `\u2068${name}\u2069`;

/**
 * What a task used of a material, today or on one of the days the API still
 * takes (docs/25 §6) — online or not: every entry is kept on the phone under
 * its key and sent from there. The materials are kept as read, to enter
 * without network. Quantities only, never a price.
 */
export function ConsumptionScreen({ worksiteId, taskId, taskLabel }: { worksiteId: string; taskId: string; taskLabel: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const online = useOnline();
  const access = useAccessKnown();
  const records = usePermission(Permission.CONSUMPTION_RECORD, worksiteId);
  const [correcting, setCorrecting] = useState<IMaterialConsumption | null>(null);
  const choices = useQuery({
    queryKey: consumptionKeys.choices(accountId, worksiteId, taskId),
    queryFn: (): Promise<Read<MaterialChoice[]>> =>
      fromApiOrPhone(
        () => fetchChoices(worksiteId, taskId),
        (read) => keepChoices(accountId, worksiteId, taskId, read),
        (read) => read,
        () => readChoices(accountId, worksiteId, taskId),
      ),
    enabled: Boolean(accountId) && records,
    networkMode: 'always',
    gcTime: 60_000,
  });

  if (access.state !== 'known') {
    return (
      <Screen>
        <RightsPending access={access} loading="consumptions.loading" failed="consumptions.failed" />
      </Screen>
    );
  }
  if (!records) {
    return (
      <Screen>
        <AppText variant="muted">{t('consumptions.notAllowed')}</AppText>
      </Screen>
    );
  }
  if (!choices.data) {
    return (
      <Screen>
        <AppText variant="title">{taskLabel}</AppText>
        {!online ? (
          <AppText variant="muted">{t('consumptions.offline')}</AppText>
        ) : choices.isError ? (
          <>
            <AppText variant="muted">{t('consumptions.failed')}</AppText>
            <Button onPress={() => void choices.refetch()}>{t('worksites.retry')}</Button>
          </>
        ) : (
          <AppText variant="muted">{t('consumptions.loading')}</AppText>
        )}
      </Screen>
    );
  }
  const { value: list, keptAt } = choices.data;
  return (
    <Screen edges={['bottom']}>
      <AppText variant="title">{taskLabel}</AppText>
      {keptAt !== null && <KeptOn at={keptAt} />}
      <Waiting taskId={taskId} />
      {list.length === 0 ? (
        <AppText variant="muted">{t('consumptions.noMaterial')}</AppText>
      ) : (
        <Entry key={correcting?.id ?? 'new'} worksiteId={worksiteId} taskId={taskId} taskLabel={taskLabel} choices={list} correcting={correcting} onDone={() => setCorrecting(null)} />
      )}
      {online && <Lines worksiteId={worksiteId} taskId={taskId} taskLabel={taskLabel} onCorrect={setCorrecting} />}
    </Screen>
  );
}

function KeptOn({ at }: { at: number }) {
  const { t, locale } = useI18n();
  return <AppText variant="muted">{t('consumptions.keptOn', { day: formatDay(siteDay(new Date(at)), locale), time: siteTime(new Date(at).toISOString(), locale) })}</AppText>;
}

/** The site's day, read again when the app comes back to the front: a screen left open past midnight offers the right days. */
function useSiteToday(): [string, (day: string) => void] {
  const [today, setToday] = useState(siteDay);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => state === 'active' && setToday(siteDay()));
    return () => listener.remove();
  }, []);
  return [today, setToday];
}

interface EntryProps {
  worksiteId: string;
  taskId: string;
  taskLabel: string;
  choices: readonly MaterialChoice[];
  /** A line read, corrected here: the entry opens filled with it, and is sent as one `replace`. */
  correcting: IMaterialConsumption | null;
  onDone(): void;
}

function Entry({ worksiteId, taskId, taskLabel, choices, correcting, onDone }: EntryProps) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const queue = useConsumptionQueue();
  const [today, setToday] = useSiteToday();
  const days = useMemo(() => daysOffered(today), [today]);
  const [usedOn, setUsedOn] = useState(correcting?.usedOn ?? today);
  const [materialId, setMaterialId] = useState<string | null>(correcting?.materialId ?? (choices.length === 1 ? choices[0]!.materialId : null));
  const [typed, setTyped] = useState(correcting ? formatQuantity(correcting.quantity) : '');
  const [said, setSaid] = useState<{ key: string; error: boolean; entry?: string } | null>(null);
  const { busy, once } = useOneEntry();
  // « Kept on the phone » says the entry waits: once it has left the queue — sent, or refused and said in
  // the list below — it no longer does, and the words go.
  const shown = said?.entry !== undefined && !queue.entries.some((entry) => entry.key === said.entry && entry.refused === undefined) ? null : said;
  const words = useKeptWords('consumptions');
  const chosen = choices.find((choice) => choice.materialId === materialId);
  const unit = chosen ? t(`units.${chosen.unit}`) : '';

  async function send() {
    const quantity = quantityOf(typed);
    if (!chosen || quantity === null) {
      setSaid({ key: chosen ? 'consumptions.problems.quantity' : 'consumptions.problems.material', error: true });
      return;
    }
    // Past midnight since the days were offered: a day gone is not sent to be refused.
    const now = siteDay();
    if (now !== today) {
      setToday(now);
    }
    if (!daysOffered(now).includes(usedOn)) {
      setSaid({ key: 'consumptions.problems.day', error: true });
      return;
    }
    await once(async (newKey) => {
      // Its key made now, once: however many times it leaves, the API records it once.
      const key = newKey();
      await queue.record({
        key,
        worksiteId,
        taskId,
        taskLabel,
        materialId: chosen.materialId,
        materialName: materialName(chosen, locale),
        unit: chosen.unit,
        quantity,
        usedOn,
        ...(correcting ? { replaces: correcting.id } : {}),
      });
      setTyped('');
      setSaid({ key: 'consumptions.kept', error: false, entry: key });
      if (correcting) {
        onDone();
      }
    });
  }

  return (
    <Card style={styles.card}>
      {correcting && (
        <>
          <AppText variant="title">{t('consumptions.correcting', { line: lineOf(correcting, t, locale) })}</AppText>
          <Button onPress={onDone}>{t('consumptions.stopCorrecting')}</Button>
        </>
      )}
      <AppText variant="muted">{t('consumptions.material')}</AppText>
      <View style={styles.row}>
        {choices.map((choice) => (
          <Chip key={choice.materialId} on={choice.materialId === materialId} label={materialName(choice, locale)} onPress={() => (setMaterialId(choice.materialId), setSaid(null))} />
        ))}
      </View>
      {chosen?.planned != null && <AppText variant="small">{t('consumptions.planned', { amount: amountOf(chosen.planned, chosen.unit, t) })}</AppText>}
      <AppText variant="muted">{t('consumptions.day')}</AppText>
      <View style={styles.row}>
        {days.map((day, index) => (
          <Chip key={day} on={day === usedOn} label={index === 0 ? t('consumptions.today') : index === 1 ? t('consumptions.yesterday') : formatDay(day, locale)} onPress={() => (setUsedOn(day), setSaid(null))} />
        ))}
      </View>
      {/* The API counts its seven days from when the entry arrives: the oldest one, kept offline past midnight, may come back refused. */}
      {usedOn === days[days.length - 1] && <AppText variant="small">{t('consumptions.oldestDay')}</AppText>}
      <View style={[styles.row, { flexWrap: 'nowrap' }]}>
        <TextInput
          value={typed}
          onChangeText={(value) => (setTyped(value), setSaid(null))}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={colors.fgSubtle}
          accessibilityLabel={chosen ? t('consumptions.quantityOf', { unit, material: materialName(chosen, locale) }) : t('consumptions.quantity')}
          style={[styles.field, { color: colors.fg, borderColor: colors.border, flex: 1 }]}
        />
        <AppText variant="muted">{unit}</AppText>
      </View>
      {shown && (
        <View accessibilityRole={shown.error ? 'alert' : undefined}>
          <AppText style={shown.error ? { color: colors.danger } : undefined}>{t(shown.error ? shown.key : words(shown.key))}</AppText>
        </View>
      )}
      <Button variant="primary" onPress={() => void send()} disabled={busy}>
        {t(correcting ? 'consumptions.recordCorrection' : 'consumptions.record')}
      </Button>
    </Card>
  );
}

/** This task's entries still on the phone: waiting to leave, or refused — and those given up for age. */
function Waiting({ taskId }: { taskId: string }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const { entries, dropped, acknowledgeDropped, discard } = useConsumptionQueue();
  const here = entries.filter((entry) => entry.taskId === taskId);
  const refused = here.filter((entry) => entry.refused !== undefined);
  const waiting = here.filter((entry) => entry.refused === undefined);
  if (here.length === 0 && dropped === 0) {
    return null;
  }
  return (
    <Card style={styles.card}>
      {dropped > 0 && (
        <>
          <AppText>{t('consumptions.dropped', { count: dropped })}</AppText>
          <Button onPress={acknowledgeDropped}>{t('consumptions.understood')}</Button>
        </>
      )}
      {/* Refused, said as such: never counted among those still to leave. */}
      {refused.length > 0 && (
        <AppText variant="title" style={{ color: colors.danger }}>
          {t('consumptions.refusedCount', { count: refused.length })}
        </AppText>
      )}
      {waiting.length > 0 && <AppText variant="title">{t('consumptions.waiting', { count: waiting.length })}</AppText>}
      {here.map((entry) => (
        <View key={entry.key} style={{ gap: 4 }}>
          <AppText>{t(entry.cancels ? 'consumptions.cancelLine' : entry.replaces ? 'consumptions.replaceLine' : 'consumptions.line', { material: isolated(entry.materialName), amount: amountOf(entry.quantity, entry.unit, t), day: formatDay(entry.usedOn, locale) })}</AppText>
          <AppText variant="small" style={entry.refused ? { color: colors.danger } : undefined}>
            {t(entry.refused ? `consumptions.errors.${entry.refused}` : 'consumptions.notYetSent')}
          </AppText>
          {entry.refused && <Button onPress={() => discard(entry.key)}>{t('consumptions.discard')}</Button>}
        </View>
      ))}
    </Card>
  );
}

type T = (key: string, values?: Record<string, string | number>) => string;

/** A line as said in a sentence: its material, its quantity with its unit, its day. */
function lineOf(line: IMaterialConsumption, t: T, locale: 'fr' | 'ar'): string {
  return t('consumptions.line', { material: isolated(materialName(line, locale)), amount: amountOf(line.quantity, line.unit, t), day: formatDay(line.usedOn, locale) });
}

/**
 * The task's lines over the days still open to a change (docs/25 §5), read
 * online: each one cancelled or corrected from here — one write in the queue.
 * One with a change on its way says so, and offers nothing more.
 */
function Lines({ worksiteId, taskId, taskLabel, onCorrect }: { worksiteId: string; taskId: string; taskLabel: string; onCorrect(line: IMaterialConsumption): void }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const queue = useConsumptionQueue();
  const [today] = useSiteToday();
  const days = daysOffered(today);
  const from = days[days.length - 1]!;
  const lines = useQuery({
    queryKey: consumptionKeys.lines(user?.id ?? '', worksiteId, taskId, from, today),
    queryFn: () => fetchLines(worksiteId, taskId, from, today),
    enabled: Boolean(user),
    gcTime: 0,
  });
  const [asking, setAsking] = useState<string | null>(null);
  const { busy, once } = useOneEntry();
  const changing = new Set(queue.entries.flatMap((entry) => [entry.cancels, entry.replaces]).filter(Boolean));
  if (lines.isError) {
    return <AppText variant="muted">{t('consumptions.linesFailed')}</AppText>;
  }
  if (!lines.data || lines.data.length === 0) {
    return null;
  }
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('consumptions.lines')}</AppText>
      {lines.data.map((line) => {
        const named = lineOf(line, t, locale);
        const out = line.cancelledAt !== null;
        return (
          <View key={line.id} style={{ gap: 4 }}>
            <AppText style={out ? { textDecorationLine: 'line-through' } : undefined}>{named}</AppText>
            <AppText variant="small">
              {out ? t(line.replacedById ? 'consumptions.replaced' : 'consumptions.cancelled') : changing.has(line.id) ? t('consumptions.changePending') : t('consumptions.by', { name: isolated(line.recordedByLabel) })}
            </AppText>
            {!out && !changing.has(line.id) && days.includes(line.usedOn) && (
              asking === line.id ? (
                <View style={styles.row}>
                  <AppText>{t('consumptions.confirmCancel')}</AppText>
                  <Button onPress={() => setAsking(null)}>{t('consumptions.keep')}</Button>
                  <Button
                    variant="primary"
                    accessibilityLabel={t('consumptions.cancelNamed', { line: named })}
                    disabled={busy}
                    onPress={() =>
                      void once(async (newKey) => {
                        setAsking(null);
                        await queue.record({ key: newKey(), worksiteId, taskId, taskLabel, materialId: line.materialId, materialName: materialName(line, locale), unit: line.unit, quantity: line.quantity, usedOn: line.usedOn, cancels: line.id });
                      })
                    }
                  >
                    {t('consumptions.cancel')}
                  </Button>
                </View>
              ) : (
                <View style={styles.row}>
                  <Button accessibilityLabel={t('consumptions.correctNamed', { line: named })} onPress={() => onCorrect(line)}>
                    {t('consumptions.correct')}
                  </Button>
                  <Button accessibilityLabel={t('consumptions.cancelNamed', { line: named })} onPress={() => setAsking(line.id)}>
                    {t('consumptions.cancel')}
                  </Button>
                </View>
              )
            )}
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm, fontSize: 16, textAlign: 'auto', minHeight: 44 },
});
