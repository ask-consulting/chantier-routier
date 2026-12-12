import { Permission, type IEquipmentLogProblem } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { daysOffered } from '@/features/consumptions/model/consumption';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { RightsPending } from '@/features/session/rights-pending';
import { useSession } from '@/features/session/session-provider';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { equipmentDayKeys, fetchDay } from '../api';
import { checkEntry, limitsSaid, neighboursOf, type Typed } from '../model/entry';
import type { DayMachine } from '../model/log';
import { useEquipmentDayQueue } from '../offline/queue-provider';
import type { QueuedLog } from '../offline/queue';
import { keepDay, readDay } from '../offline/storage';

type T = (key: string, values?: Record<string, string | number>) => string;

/** A name in a sentence shown: isolated, so a Latin name keeps its place in an Arabic one. */
const isolated = (name: string) => `\u2068${name}\u2069`;

/** The values of a day, said in one stretch: « horomètre 4 512, 7 heures de marche, 1 heure de panne, 100 litres à la cuve, 20 litres à la station ». */
export function valuesSaid(values: Pick<QueuedLog, 'meterReading' | 'runningHours' | 'breakdownHours' | 'tankLiters' | 'stationLiters'>, t: T): string {
  const hours = (count: number) => `${formatQuantity(count)} ${t('equipmentDay.hourWord', { count })}`;
  const liters = (count: number) => `${formatQuantity(count)} ${t('equipmentDay.literWord', { count })}`;
  return [
    values.meterReading === null ? null : t('equipmentDay.meterSaid', { n: formatQuantity(values.meterReading) }),
    t('equipmentDay.runningSaid', { hours: hours(values.runningHours) }),
    values.breakdownHours > 0 ? t('equipmentDay.breakdownSaid', { hours: hours(values.breakdownHours) }) : null,
    values.tankLiters === null ? null : t('equipmentDay.tankSaid', { liters: liters(values.tankLiters) }),
    values.stationLiters === null ? null : t('equipmentDay.stationSaid', { liters: liters(values.stationLiters) }),
  ]
    .filter((part): part is string => part !== null)
    .join(', ');
}

/**
 * The machines on the worksite that day, and their log (docs/30 §6): each
 * entered online or not — kept on the phone under its key and sent from
 * there, checked first against the API's bounds. The day's machines are kept
 * as read, to log without network. Never a price.
 */
export function EquipmentDayScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const online = useOnline();
  const access = useAccessKnown();
  const logs = usePermission(Permission.EQUIPMENT_LOG, worksiteId);
  const [today] = useState(siteDay);
  const [date, setDate] = useState(today);
  const days = daysOffered(today);
  const machines = useQuery({
    queryKey: equipmentDayKeys.day(accountId, worksiteId, date),
    queryFn: (): Promise<Read<DayMachine[]>> =>
      fromApiOrPhone(
        () => fetchDay(worksiteId, date),
        (read) => keepDay(accountId, worksiteId, date, read),
        (read) => read,
        () => readDay(accountId, worksiteId, date),
      ),
    enabled: Boolean(accountId) && logs,
    networkMode: 'always',
    gcTime: 60_000,
  });

  if (access.state !== 'known') {
    return (
      <Screen>
        <RightsPending access={access} loading="equipmentDay.loading" failed="equipmentDay.failed" />
      </Screen>
    );
  }
  if (!logs) {
    return (
      <Screen>
        <AppText variant="muted">{t('equipmentDay.notAllowed')}</AppText>
      </Screen>
    );
  }
  return (
    <Screen>
      <AppText variant="title">{t('equipmentDay.title')}</AppText>
      <View style={styles.row}>
        {days.map((day, index) => (
          <Chip key={day} on={day === date} label={index === 0 ? t('consumptions.today') : index === 1 ? t('consumptions.yesterday') : formatDay(day, locale)} onPress={() => setDate(day)} />
        ))}
      </View>
      {!machines.data ? (
        !online ? (
          <AppText variant="muted">{t('equipmentDay.offline')}</AppText>
        ) : machines.isError ? (
          <>
            <AppText variant="muted">{t('equipmentDay.failed')}</AppText>
            <Button onPress={() => void machines.refetch()}>{t('worksites.retry')}</Button>
          </>
        ) : (
          <AppText variant="muted">{t('equipmentDay.loading')}</AppText>
        )
      ) : (
        <>
          {machines.data.keptAt !== null && (
            <AppText variant="muted">
              {t('equipmentDay.keptOn', { day: formatDay(siteDay(new Date(machines.data.keptAt)), locale), time: siteTime(new Date(machines.data.keptAt).toISOString(), locale) })}
            </AppText>
          )}
          {machines.data.value.length === 0 ? (
            <AppText variant="muted">{t('equipmentDay.none')}</AppText>
          ) : (
            machines.data.value.map((machine) => <Machine key={machine.equipmentId} machine={machine} worksiteId={worksiteId} date={date} />)
          )}
        </>
      )}
    </Screen>
  );
}

function problemSaid(problem: IEquipmentLogProblem, t: T, locale: 'fr' | 'ar'): string {
  const name = problem.code.split('.').pop()!;
  const { previous, next, on } = problem.params ?? {};
  if (previous !== undefined || next !== undefined) {
    return t(`equipmentDay.problems.${name}${previous !== undefined ? 'Previous' : 'Next'}`, { ...limitsSaid(), n: formatQuantity(Number(previous ?? next)), day: formatDay(String(on), locale) });
  }
  return t(`equipmentDay.problems.${name}`, limitsSaid());
}

function Machine({ machine, worksiteId, date }: { machine: DayMachine; worksiteId: string; date: string }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const queue = useEquipmentDayQueue();
  const [open, setOpen] = useState(false);
  const entry = queue.entries.find((one) => one.equipmentId === machine.equipmentId && one.date === date);
  const name = machine.fleetNumber ? `${machine.designation} ${machine.fleetNumber}` : machine.designation;
  const state = entry
    ? entry.refused
      ? t(`equipmentDay.errors.${entry.refused}`)
      : t('equipmentDay.waiting', { values: valuesSaid(entry, t) })
    : machine.log
      ? t('equipmentDay.logged', { values: valuesSaid(machine.log, t) })
      : t('equipmentDay.toLog');
  return (
    <Card style={styles.card}>
      {/* Read in one stretch: the machine and its state, beside its buttons, never around them. */}
      <View accessible accessibilityLabel={`${name}, ${state}`}>
        <AppText variant="title">{isolated(name)}</AppText>
        <AppText variant="small" style={entry?.refused ? { color: colors.danger } : undefined}>
          {state}
        </AppText>
      </View>
      {entry?.refused && <Button onPress={() => queue.discard(entry.key)}>{t('equipmentDay.discard')}</Button>}
      {/* Waiting still, it may be entered again: the new entry takes its place in the queue. */}
      {!machine.log && !open && (
        <Button variant="primary" accessibilityLabel={t('equipmentDay.logNamed', { machine: name })} onPress={() => setOpen(true)}>
          {t('equipmentDay.log')}
        </Button>
      )}
      {open && <Entry machine={machine} name={name} worksiteId={worksiteId} date={date} locale={locale} onDone={() => setOpen(false)} />}
    </Card>
  );
}

function Entry({ machine, name, worksiteId, date, locale, onDone }: { machine: DayMachine; name: string; worksiteId: string; date: string; locale: 'fr' | 'ar'; onDone(): void }) {
  const { t } = useI18n();
  const colors = useColors();
  const queue = useEquipmentDayQueue();
  const [typed, setTyped] = useState<Typed>({ meter: '', running: '', breakdown: '', tank: '', station: '', note: '' });
  const [problems, setProblems] = useState<IEquipmentLogProblem[]>([]);
  const { busy, once } = useOneEntry();
  const field = (key: keyof Typed, label: string, numeric = true) => (
    <TextInput
      value={typed[key]}
      onChangeText={(value) => (setTyped((before) => ({ ...before, [key]: value })), setProblems([]))}
      keyboardType={numeric ? 'decimal-pad' : 'default'}
      placeholder={label}
      placeholderTextColor={colors.fgSubtle}
      accessibilityLabel={t('equipmentDay.fieldNamed', { field: label, machine: name })}
      style={[styles.field, { color: colors.fg, borderColor: colors.border }]}
    />
  );

  async function send() {
    const checked = checkEntry(typed, date, new Date(), neighboursOf(machine, queue.entries, date));
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    await once(async (newKey) => {
      // Its key made now, once: however many times it leaves, the API logs it once.
      await queue.record({ key: newKey(), worksiteId, equipmentId: machine.equipmentId, designation: machine.designation, fleetNumber: machine.fleetNumber, date, ...checked.values });
      onDone();
    });
  }

  return (
    <View style={{ gap: space.sm }}>
      {machine.previousMeter && <AppText variant="small">{t('equipmentDay.lastMeter', { n: formatQuantity(machine.previousMeter.reading), day: formatDay(machine.previousMeter.on, locale) })}</AppText>}
      {field('meter', t('equipmentDay.meter'))}
      {field('running', t('equipmentDay.running'))}
      {field('breakdown', t('equipmentDay.breakdown'))}
      {/* In the order of the site: the tank first, then the station. */}
      {field('tank', t('equipmentDay.tank'))}
      {field('station', t('equipmentDay.station'))}
      {field('note', t('equipmentDay.note'), false)}
      {problems.length > 0 && (
        <View accessibilityRole="alert">
          {problems.map((problem) => (
            <AppText key={`${problem.field}-${problem.code}`} style={{ color: colors.danger }}>
              {problemSaid(problem, t, locale)}
            </AppText>
          ))}
        </View>
      )}
      <View style={styles.row}>
        <Button onPress={onDone}>{t('equipmentDay.cancel')}</Button>
        <Button variant="primary" onPress={() => void send()} disabled={busy}>
          {t('equipmentDay.record')}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm, fontSize: 16, textAlign: 'auto', minHeight: 44 },
});
