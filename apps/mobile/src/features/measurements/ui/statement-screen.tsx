import { ApiError, MeasurementStatus, Permission, SignatureMode, siteToday, type IMeasurementStatement } from '@chantia/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
import { REASON_MAX, measurementKeys, refuse, sign, useIsEngineer, useStatement } from '../api';
import { STATUS_TONE } from './statements-screen';

/** A name in a sentence: isolated, whatever its script. */
const named = (name: string | null) => `\u2068${name ?? ''}\u2069`;

export function StatementScreen({ id, worksiteId }: { id: string; worksiteId: string }) {
  const { user } = useSession();
  return user ? <StatementOf accountId={user.id} id={id} worksiteId={worksiteId} /> : null;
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
function StatementOf({ accountId, id, worksiteId }: { accountId: string; id: string; worksiteId: string }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const online = useOnline();
  const queryClient = useQueryClient();
  const statement = useStatement(accountId, id);
  const isEngineer = useIsEngineer(accountId);
  const signs = usePermission(Permission.MEASUREMENT_SIGN, worksiteId);
  const [step, setStep] = useState<'idle' | 'confirm' | 'refuse'>('idle');
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const data = statement.data;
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
    if (sending) {
      return;
    }
    setSending(true);
    setFailed(null);
    try {
      const done = await write();
      queryClient.setQueryData(measurementKeys.one(accountId, id), done);
      void queryClient.invalidateQueries({ queryKey: measurementKeys.list(accountId, worksiteId) });
      setStep('idle');
      setReason('');
    } catch (error) {
      const key = failureOf(error);
      setFailed(key);
      if (key === 'measurements.changed') {
        // Changed meanwhile: what stands now is read, and the person decides again.
        setStep('idle');
        void statement.refetch();
      }
    } finally {
      setSending(false);
    }
  };
  const waiting = data.status === MeasurementStatus.SUBMITTED && isEngineer && signs;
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
          {line.note ? <AppText variant="small">{line.note}</AppText> : null}
        </Card>
      ))}
      {failed ? <AppText style={{ color: colors.danger }}>{t(failed)}</AppText> : null}
      {waiting && !online ? <AppText variant="muted">{t('measurements.signOnline')}</AppText> : null}
      {waiting && online && step === 'idle' ? (
        <View style={styles.actions}>
          <Button variant="primary" onPress={() => setStep('confirm')}>
            {t('measurements.sign')}
          </Button>
          <Button onPress={() => setStep('refuse')}>{t('measurements.refuse')}</Button>
        </View>
      ) : null}
      {waiting && online && step === 'confirm' ? (
        <Card style={styles.card}>
          <AppText>{t('measurements.signConfirm', { number: data.number })}</AppText>
          <Button variant="primary" disabled={sending} onPress={() => void send(() => sign(id, data.version))}>
            {t('measurements.signNow')}
          </Button>
          <Button variant="ghost" onPress={() => setStep('idle')}>
            {t('measurements.cancel')}
          </Button>
        </Card>
      ) : null}
      {waiting && online && step === 'refuse' ? (
        <Card style={styles.card}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            accessibilityLabel={t('measurements.reason')}
            placeholder={t('measurements.reason')}
            multiline
            maxLength={REASON_MAX}
            style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
          />
          <Button variant="primary" disabled={sending || reason.trim() === ''} onPress={() => void send(() => refuse(id, data.version, reason.trim()))}>
            {t('measurements.refuseNow')}
          </Button>
          <Button variant="ghost" onPress={() => setStep('idle')}>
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
