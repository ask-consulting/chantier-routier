import { ApiError, MEASUREMENT_REASON_MAX, MeasurementStatus, Permission, SignatureMode, siteToday, type IMeasurementStatement } from '@chantia/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { formatDay } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { NetworkError } from '@/shared/api/http-client';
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

/** Why a signature or a refusal did not go, in a key — the statement read again where it changed. */
function failureOf(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'measurements.sendOffline';
  }
  if (error instanceof ApiError && error.status === 409) {
    return 'measurements.changed';
  }
  if (error instanceof ApiError && error.status === 403) {
    return 'measurements.notYours';
  }
  return 'measurements.sendFailed';
}

/**
 * One statement as the client's engineer reads it: its period, what it keeps
 * item by item — quantities, never a price — then « Viser » or « Refuser »
 * with a reason, while it waits for them. Online only: a signature is never
 * queued, it is given while the statement is the one read.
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

  if (!data) {
    const key = !online ? 'measurements.online' : statement.isError ? 'measurements.oneFailed' : 'measurements.loading';
    return (
      <Screen>
        <AppText variant="muted">{t(key)}</AppText>
        {online && statement.isError ? <Button onPress={() => void statement.refetch()}>{t('worksites.retry')}</Button> : null}
      </Screen>
    );
  }
  const send = async (write: () => Promise<IMeasurementStatement>) => {
    // A ref, not the state: two taps in one frame both see the state unchanged.
    if (lock.current) {
      return;
    }
    lock.current = true;
    setSending(true);
    setFailed(null);
    try {
      const done = await write();
      queryClient.setQueryData(measurementKeys.one(accountId, id), done);
      void queryClient.invalidateQueries({ queryKey: measurementKeys.list(accountId, done.worksiteId) });
      setStep({ kind: 'idle' });
      setReason('');
    } catch (error) {
      const key = failureOf(error);
      setFailed(key);
      if (key === 'measurements.changed') {
        // Changed meanwhile: what stands now is read, and the person decides again.
        setStep({ kind: 'idle' });
        void statement.refetch();
      }
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  const waiting = data.status === MeasurementStatus.SUBMITTED && isEngineer && signs;
  const problem = reasonProblem(reason);
  // Read again while deciding — back to the foreground, say — and changed: the step closes, and the person decides again on what stands now.
  const shown = step.kind !== 'idle' && step.version === data.version ? step : null;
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
      {failed ? <AppText style={{ color: colors.danger }}>{t(failed)}</AppText> : null}
      {waiting && !online ? <AppText variant="muted">{t('measurements.signOnline')}</AppText> : null}
      {waiting && online && shown === null ? (
        <View style={styles.actions}>
          <Button variant="primary" onPress={() => setStep({ kind: 'confirm', version: data.version })}>
            {t('measurements.sign')}
          </Button>
          <Button onPress={() => setStep({ kind: 'refuse', version: data.version })}>{t('measurements.refuse')}</Button>
        </View>
      ) : null}
      {waiting && online && shown?.kind === 'confirm' ? (
        <Card style={styles.card}>
          <AppText>{t('measurements.signConfirm', { number: data.number })}</AppText>
          <Button variant="primary" disabled={sending} onPress={() => void send(() => sign(id, shown.version))}>
            {t('measurements.signNow')}
          </Button>
          <Button variant="ghost" onPress={() => setStep({ kind: 'idle' })}>
            {t('measurements.cancel')}
          </Button>
        </Card>
      ) : null}
      {waiting && online && shown?.kind === 'refuse' ? (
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
          <Button variant="primary" disabled={sending || problem !== null} onPress={() => void send(() => refuse(id, shown.version, reason.trim()))}>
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
