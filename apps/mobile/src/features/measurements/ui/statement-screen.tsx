import { ApiError, MEASUREMENT_REASON_MAX, MeasurementStatus, Permission, SignatureMode, siteToday, type IMeasurementStatement } from '@chantia/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { formatDay } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { SessionChangedError } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, Notice, Screen } from '@/shared/ui/kit';
import { measurementKeys, reasonProblem, refuse, sign, useIsEngineer, useStatement } from '../api';
import { STATUS_TONE } from './statements-screen';

/** A name in a sentence: isolated, whatever its script. */
const named = (name: string | null) => `\u2068${name ?? ''}\u2069`;

export function StatementScreen({ id }: { id: string }) {
  const { user } = useSession();
  return user ? <StatementOf accountId={user.id} id={id} /> : null;
}

/**
 * What a signature or a refusal that failed leaves behind. `noAnswer`: it may
 * have been done. `changed`: the statement is no longer the one read — a
 * refusal sent twice answers 404, the draft being out of the engineer's
 * sight. Both are read again before anything else is said; any other answer
 * is a refusal, in a key.
 */
function failureOf(error: unknown): 'noAnswer' | 'changed' | 'measurements.notYours' | 'measurements.sendFailed' {
  if (error instanceof SessionChangedError) {
    return 'measurements.sendFailed';
  }
  if (!(error instanceof ApiError) || error.status >= 500 || error.status === 408) {
    return 'noAnswer';
  }
  if (error.status === 409 || error.status === 404) {
    return 'changed';
  }
  return error.status === 403 ? 'measurements.notYours' : 'measurements.sendFailed';
}

const notFound = (error: unknown): boolean => error instanceof ApiError && error.status === 404;

/**
 * One statement as the client's engineer reads it: its period, what it keeps
 * item by item — quantities, never a price — then « Viser » or « Refuser »
 * with a reason, while it waits for them. Online only: a signature is never
 * queued, it is given while the statement is the one read. With no answer, it
 * may have been done: nothing is decided again until the statement is read.
 */
function StatementOf({ accountId, id }: { accountId: string; id: string }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const online = useOnline();
  const queryClient = useQueryClient();
  const statement = useStatement(accountId, id);
  const isEngineer = useIsEngineer(accountId);
  const data = statement.data;
  // The statement's own worksite, as the API answers it — never the one the link named.
  const signs = usePermission(Permission.MEASUREMENT_SIGN, data?.worksiteId ?? '');
  // The version is fixed when the person opens the confirmation or the refusal: what is sent is what they read.
  const [step, setStep] = useState<{ kind: 'idle' } | { kind: 'confirm' | 'refuse'; version: number }>({ kind: 'idle' });
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A sending whose end is not known: the version it was sent on, and when the statement shown then had been read.
  const [doubt, setDoubt] = useState<{ why: 'noAnswer' | 'changed'; version: number; readAt: number | undefined } | null>(null);

  if (!data) {
    const key = !online ? 'measurements.online' : statement.isError ? 'measurements.oneFailed' : 'measurements.loading';
    return (
      <Screen>
        <AppText variant="muted">{t(key)}</AppText>
        {online && statement.isError ? <Button onPress={() => void statement.refetch()}>{t('worksites.retry')}</Button> : null}
      </Screen>
    );
  }
  const waiting = data.status === MeasurementStatus.SUBMITTED && isEngineer && signs;
  // Taken back, or refused — by this very phone, its answer lost: whose it was is not said.
  if (waiting && notFound(statement.error)) {
    return (
      <Screen>
        <AppText variant="title">{t('measurements.number', { number: data.number })}</AppText>
        <Notice>{t('measurements.gone')}</Notice>
      </Screen>
    );
  }
  const readAgain = async () => {
    await statement.refetch();
    void queryClient.invalidateQueries({ queryKey: measurementKeys.list(accountId, data.worksiteId) });
  };
  const send = async (version: number, write: () => Promise<IMeasurementStatement>) => {
    // A ref, not the state: two taps in one frame both see the state unchanged.
    if (lock.current) {
      return;
    }
    lock.current = true;
    setSending(true);
    setFailed(null);
    setDoubt(null);
    try {
      const done = await write();
      queryClient.setQueryData(measurementKeys.one(accountId, id), done);
      void queryClient.invalidateQueries({ queryKey: measurementKeys.list(accountId, done.worksiteId) });
      setStep({ kind: 'idle' });
      setReason('');
    } catch (error) {
      const failure = failureOf(error);
      if (failure === 'noAnswer' || failure === 'changed') {
        // What stands now is read, and the person decides again.
        const queryKey = measurementKeys.one(accountId, id);
        setDoubt({ why: failure, version, readAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt });
        setStep({ kind: 'idle' });
        // Left and opened again, the screen reads it too, however recent the copy in memory.
        void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
        void readAgain();
      } else {
        setFailed(failure);
      }
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  const problem = reasonProblem(reason);
  // Read again while deciding — back to the foreground, say — and changed: the step closes, and the person decides again on what stands now.
  const shown = step.kind !== 'idle' && step.version === data.version ? step : null;
  const unread = doubt !== null && doubt.readAt === statement.dataUpdatedAt;
  // Never decided on a statement whose state is not known: not read since, or opened on an old copy being read.
  const lost = waiting && statement.isError;
  const closed = unread || lost || (shown === null && statement.isFetching && statement.isStale);
  const said = unread
    ? `measurements.${doubt.why === 'noAnswer' ? 'noAnswer' : 'mustRead'}`
    : lost
      ? 'measurements.mustRead'
      : doubt && data.status === MeasurementStatus.SUBMITTED
        ? `measurements.${data.version === doubt.version ? 'notRecorded' : 'changed'}`
        : failed;
  const on = (iso: string | null) => (iso ? formatDay(siteToday(new Date(iso)), locale) : '');
  return (
    <Screen>
      <AppText variant="title">{t('measurements.number', { number: data.number })}</AppText>
      <AppText variant="muted">{t('measurements.period', { start: formatDay(data.periodStart, locale), end: formatDay(data.periodEnd, locale) })}</AppText>
      <Badge tone={STATUS_TONE[data.status]}>{t(waiting ? 'measurements.toSign' : `measurements.status.${data.status}`)}</Badge>
      {data.status === MeasurementStatus.SIGNED ? (
        <Notice>
          {t(data.signatureMode === SignatureMode.OFFLINE ? 'measurements.signedOffline' : 'measurements.signedBy', { name: named(data.signerName), day: on(data.signedAt) })}
        </Notice>
      ) : data.returnReason ? (
        <Notice>
          {t(data.returnedByEngineer ? 'measurements.refusedBy' : 'measurements.takenBackBy', { name: named(data.returnedByLabel), reason: named(data.returnReason) })}
        </Notice>
      ) : null}
      {(data.lines ?? []).map((line) => (
        <Card key={line.contractItemId} style={styles.card}>
          <AppText style={{ fontWeight: '600' }}>{`${line.number} · \u2068${line.label}\u2069`}</AppText>
          <AppText>{t('measurements.quantity', { quantity: `\u2066${formatQuantity(line.quantity)}\u2069`, unit: line.unit })}</AppText>
          {line.note ? <AppText variant="small">{`\u2068${line.note}\u2069`}</AppText> : null}
        </Card>
      ))}
      {said ? <AppText style={{ color: colors.danger }}>{t(said)}</AppText> : null}
      {online && (unread || lost) ? (
        <Button disabled={statement.isFetching} onPress={() => void readAgain()}>
          {t('measurements.readAgain')}
        </Button>
      ) : null}
      {waiting && !online ? <AppText variant="muted">{t('measurements.signOnline')}</AppText> : null}
      {waiting && online && !closed && shown === null ? (
        <View style={styles.actions}>
          <Button variant="primary" onPress={() => setStep({ kind: 'confirm', version: data.version })}>
            {t('measurements.sign')}
          </Button>
          <Button onPress={() => setStep({ kind: 'refuse', version: data.version })}>{t('measurements.refuse')}</Button>
        </View>
      ) : null}
      {waiting && online && !closed && shown?.kind === 'confirm' ? (
        <Card style={styles.card}>
          <AppText>{t('measurements.signConfirm', { number: data.number })}</AppText>
          <Button variant="primary" disabled={sending} onPress={() => void send(shown.version, () => sign(id, shown.version))}>
            {t('measurements.signNow')}
          </Button>
          <Button variant="ghost" onPress={() => setStep({ kind: 'idle' })}>
            {t('measurements.cancel')}
          </Button>
        </Card>
      ) : null}
      {waiting && online && !closed && shown?.kind === 'refuse' ? (
        <Card style={styles.card}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            accessibilityLabel={t('measurements.reason')}
            placeholder={t('measurements.reason')}
            multiline
            maxLength={MEASUREMENT_REASON_MAX}
            style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
          />
          {problem === 'hidden' || problem === 'tooLong' ? <AppText style={{ color: colors.danger }}>{t(`measurements.reasonProblem.${problem}`, { max: MEASUREMENT_REASON_MAX })}</AppText> : null}
          <Button variant="primary" disabled={sending || problem !== null} onPress={() => void send(shown.version, () => refuse(id, shown.version, reason.trim()))}>
            {t('measurements.refuseNow')}
          </Button>
          <Button variant="ghost" onPress={() => setStep({ kind: 'idle' })}>
            {t('measurements.cancel')}
          </Button>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  actions: { flexDirection: 'row', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, minHeight: 96, fontSize: text.md, textAlignVertical: 'top' },
});
