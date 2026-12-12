import { FigureAlertKind, Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSiteDay } from '@/features/attendance/use-site-day';
import { useAttendanceDay } from '@/features/attendance/queries';
import { useReceivableOrders } from '@/features/deliveries/queries';
import { fetchJournalDay } from '@/features/journal/api';
import { journalDayKey } from '@/features/journal/ui/journal-day';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { HSE_READY } from '@/features/hse/hse-ready';
import { useWorksiteFigures, useWorksites } from '@/features/worksites/queries';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { worksiteLabels } from '@/shared/lib/same-names';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Chip } from '@/shared/ui/kit';

/**
 * « Ma journée » (docs/02 §3.6): what a foreman looks at in the morning, for
 * one worksite at a time — the roll call, the trucks expected, the journal,
 * the controls to make and the tasks late. Each line only with its right on
 * that worksite, from the routes the screens behind it already read; never an
 * amount. Each line opens its screen, on that worksite.
 */
export function MyDay() {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const worksites = useWorksites(accountId).data?.value ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const worksite = worksites.find((one) => one.id === chosen) ?? worksites[0];
  const today = useSiteDay();
  const allows = useAllows();
  if (!user || !worksite) {
    return null;
  }
  const id = worksite.id;
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('myDay.title')}</AppText>
      {worksites.length > 1 && (
        <View style={styles.wrap}>
          {worksites.map((one, index) => (
            <Chip key={one.id} on={one.id === id} label={worksiteLabels(worksites)[index]!} onPress={() => setChosen(one.id)} />
          ))}
        </View>
      )}
      {/* What the route asks: timesheet:read — one who marks without reading would only get a 403. */}
      {HSE_READY && allows(Permission.HSE_REPORT, id) && (
        <Line key={`talk-${id}`} title={t('myDay.talk')} action={<Button onPress={() => router.push({ pathname: '/safety-talk', params: { worksite: id } })}>{t('myDay.openTalk')}</Button>}>
          {null}
        </Line>
      )}
      {allows(Permission.TIMESHEET_READ, id) && <RollCall key={`roll-${id}`} accountId={accountId} worksiteId={id} today={today} />}
      {allows(Permission.DELIVERY_RECORD, id) && allows(Permission.PURCHASE_READ, id) && <Trucks key={`trucks-${id}`} accountId={accountId} worksiteId={id} today={today} />}
      {allows(Permission.JOURNAL_READ, id) && <Journal key={`journal-${id}`} accountId={accountId} worksiteId={id} today={today} writes={allows(Permission.JOURNAL_WRITE, id)} />}
      <Plan key={`plan-${id}`} accountId={accountId} worksiteId={id} records={allows(Permission.PROGRESS_RECORD, id)} />
    </Card>
  );
}

function Line({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <View style={styles.line}>
      <AppText style={{ fontWeight: '600' }}>{title}</AppText>
      {children}
      {action}
    </View>
  );
}

/** Today's roll call: who is marked, who is not yet, and whether it is validated. From the phone when offline. */
function RollCall({ accountId, worksiteId, today }: { accountId: string; worksiteId: string; today: string }) {
  const { t } = useI18n();
  const read = useAttendanceDay(accountId, worksiteId, today);
  const day = read.data?.value;
  const entries = day?.entries ?? [];
  const count = (present: boolean | null) => entries.filter((entry) => entry.present === present).length;
  return (
    <Line title={t('myDay.rollCall')} action={<Button onPress={() => router.push({ pathname: '/team', params: { worksite: worksiteId } })}>{t('myDay.openRollCall')}</Button>}>
      {!day ? (
        <AppText variant="muted">{t(read.isError ? 'myDay.notRead' : 'myDay.unread')}</AppText>
      ) : entries.length === 0 ? (
        <AppText variant="muted">{t('myDay.nobody')}</AppText>
      ) : (
        <AppText>
          {t('myDay.marked', { present: count(true), absent: count(false), left: count(null) })}
          {day.validatedAt ? ` · ${t('myDay.validated')}` : ''}
        </AppText>
      )}
    </Line>
  );
}

/** The orders still awaited whose day has come — late ones said apart. Quantities only: `fetchOrders` drops the prices. */
function Trucks({ accountId, worksiteId, today }: { accountId: string; worksiteId: string; today: string }) {
  const { t } = useI18n();
  const read = useReceivableOrders(accountId, worksiteId, true);
  const orders = read.data?.value;
  const due = (orders ?? []).filter((order) => order.expectedOn !== null && order.expectedOn <= today);
  const late = due.filter((order) => order.expectedOn! < today).length;
  return (
    <Line title={t('myDay.trucks')} action={due.length > 0 && <Button onPress={() => router.push({ pathname: '/delivery', params: { worksite: worksiteId } })}>{t('myDay.receive')}</Button>}>
      {!orders ? (
        <AppText variant="muted">{t(read.isError ? 'myDay.notRead' : 'myDay.unread')}</AppText>
      ) : due.length === 0 ? (
        <AppText variant="muted">{t('myDay.noTruck')}</AppText>
      ) : (
        <>
          <AppText>{late > 0 ? t('myDay.dueLate', { count: due.length, late }) : t('myDay.due', { count: due.length })}</AppText>
          {due.map((order) => (
            <AppText key={order.id} variant="small">
              {order.reference} · {order.supplierName}
            </AppText>
          ))}
        </>
      )}
    </Line>
  );
}

/** Today's page: its notes, withdrawn ones aside, and whether it is closed. Online, as the page itself. */
function Journal({ accountId, worksiteId, today, writes }: { accountId: string; worksiteId: string; today: string; writes: boolean }) {
  const { t } = useI18n();
  const online = useOnline();
  const page = useQuery({ queryKey: journalDayKey(accountId, worksiteId, today), queryFn: () => fetchJournalDay(worksiteId, today), networkMode: 'online', gcTime: 60_000 });
  const notes = page.data?.entries.filter((entry) => entry.withdrawnAt === null).length ?? 0;
  return (
    <Line
      title={t('myDay.journal')}
      action={
        <View style={styles.wrap}>
          <Button onPress={() => router.push({ pathname: '/journal-day', params: { worksiteId } })}>{t('myDay.openJournal')}</Button>
          {writes && <Button onPress={() => router.push('/journal')}>{t('myDay.addNote')}</Button>}
        </View>
      }
    >
      {page.data ? (
        <AppText>
          {t('myDay.notes', { count: notes })}
          {page.data.closedAt ? ` · ${t('myDay.closed')}` : ''}
        </AppText>
      ) : (
        <AppText variant="muted">{t(!online ? 'myDay.online' : page.isError ? 'myDay.notRead' : 'myDay.unread')}</AppText>
      )}
    </Line>
  );
}

const KINDS = [
  [FigureAlertKind.CONTROL_MISSING, 'myDay.toControl'],
  [FigureAlertKind.CONTROL_REFUSED, 'myDay.refused'],
  [FigureAlertKind.LATE, 'myDay.late'],
] as const;

/** The plan's alerts of /figures — controls to make, refused, tasks late — named by their task. Online only. */
function Plan({ accountId, worksiteId, records }: { accountId: string; worksiteId: string; records: boolean }) {
  const { t } = useI18n();
  const online = useOnline();
  const figures = useWorksiteFigures(accountId, worksiteId);
  const alerts = figures.data?.plan?.alerts ?? [];
  const named = (kind: FigureAlertKind) =>
    alerts.filter((alert) => alert.kind === kind).map((alert) => (alert.taskId ? (alert.label ?? t('myDay.someTask')) : t('myDay.wholeWorksite')));
  const said = KINDS.map(([kind, key]) => [key, named(kind)] as const).filter(([, names]) => names.length > 0);
  return (
    <Line
      title={t('myDay.plan')}
      action={records && said.length > 0 && <Button onPress={() => router.push({ pathname: '/progress', params: { worksite: worksiteId } })}>{t('myDay.openProgress')}</Button>}
    >
      {!figures.data ? (
        <AppText variant="muted">{t(!online ? 'myDay.online' : figures.isError ? 'myDay.notRead' : 'myDay.unread')}</AppText>
      ) : said.length === 0 ? (
        <AppText variant="muted">{t('myDay.nothingLate')}</AppText>
      ) : (
        said.map(([key, names]) => <AppText key={key}>{t(key, { tasks: names.join(', ') })}</AppText>)
      )}
    </Line>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
  line: { gap: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
