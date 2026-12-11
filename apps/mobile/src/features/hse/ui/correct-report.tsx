import { HSE_LIMITS, HseEventKind, HseSeverity, type ICorrectHseEvent, type IHseEvent } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Chip } from '@/shared/ui/kit';
import { refusalKey } from '../model/refusal';
import { problemLimit } from '../model/problem-limit';
import { useCorrectHseEvent } from '../queries';

const SEVERITIES = [HseSeverity.FIRST_AID, HseSeverity.MEDICAL, HseSeverity.LOST_TIME, HseSeverity.SERIOUS];

/**
 * What the phone can correct of a report: only one read whole — not
 * anonymised, its photos and its hurt not withheld. A correction sends the
 * whole report again; what the reader did not see could not be sent back.
 */
export const correctable = (event: IHseEvent): boolean =>
  event.cancelled === null && event.description !== null && event.photos !== null && (event.kind !== HseEventKind.ACCIDENT || event.victims !== null);

/**
 * Correcting a report, under `hse:manage` (docs/36 §5): the facts, the place,
 * what was done at once and — for an accident — how serious, with why. The
 * kind, the moment, the hurt and the photos go back as read; the `updatedAt`
 * read too, so a change in between is refused, never overwritten. Online only.
 */
export function CorrectReport({ event, accountId, worksiteId }: { event: IHseEvent; accountId: string; worksiteId: string }) {
  const { t } = useI18n();
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState(event.description ?? '');
  const [place, setPlace] = useState(event.place ?? '');
  const [actions, setActions] = useState(event.immediateActions ?? '');
  const [severity, setSeverity] = useState(event.severity ?? null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const correct = useCorrectHseEvent(accountId, worksiteId, event.id);
  const accident = event.kind === HseEventKind.ACCIDENT;
  const field = [styles.field, { borderColor: colors.border, color: colors.fg, backgroundColor: colors.surfaceRaised }];

  if (!open) {
    return <Button onPress={() => setOpen(true)}>{t('hse.correctForm.open')}</Button>;
  }
  const send = () => {
    const trimmed = { description: description.trim(), place: place.trim(), actions: actions.trim(), reason: reason.trim() };
    if (trimmed.description === '') return setProblem('hse.form.descriptionRequired');
    if (trimmed.reason === '') return setProblem('hse.reasonRequired');
    if (accident && severity === null) return setProblem('hse.correctForm.severityRequired');
    setProblem(null);
    const body: ICorrectHseEvent = {
      kind: event.kind,
      occurredAt: event.occurredAt,
      taskId: event.taskId,
      description: trimmed.description,
      place: trimmed.place === '' ? null : trimmed.place,
      immediateActions: trimmed.actions === '' ? null : trimmed.actions,
      ...(accident ? { victims: (event.victims ?? []).map((one) => one.workerId), severity: severity! } : {}),
      // A correction never takes a photo off: every one attached goes back.
      photoIds: (event.photos ?? []).map((one) => one.id),
      reason: trimmed.reason,
      updatedAt: event.updatedAt,
    };
    correct.mutate(body, { onSuccess: () => setOpen(false), onError: (error) => setProblem(refusalKey(error, 'correctForm')) });
  };
  return (
    <View style={{ gap: space.sm }}>
      <TextInput value={description} onChangeText={setDescription} multiline accessibilityLabel={t('hse.form.description')} maxLength={HSE_LIMITS.descriptionMax} style={[field, { minHeight: 96 }]} />
      <TextInput value={place} onChangeText={setPlace} accessibilityLabel={t('hse.form.place')} maxLength={HSE_LIMITS.placeMax} style={field} />
      <TextInput value={actions} onChangeText={setActions} multiline accessibilityLabel={t('hse.form.immediateActions')} maxLength={HSE_LIMITS.immediateActionsMax} style={field} />
      {accident && (
        <View accessibilityRole="radiogroup" style={styles.wrap}>
          {SEVERITIES.map((one) => (
            <Chip key={one} on={severity === one} label={t(`hse.severity.${one}`)} onPress={() => setSeverity(one)} />
          ))}
        </View>
      )}
      <TextInput value={reason} onChangeText={setReason} multiline accessibilityLabel={t('hse.correctForm.reason')} placeholder={t('hse.correctForm.reason')} placeholderTextColor={colors.fgSubtle} maxLength={HSE_LIMITS.reasonMax} style={field} />
      <AppText variant="small">{t('hse.correctForm.reasonHint')}</AppText>
      {problem && (
        <View accessibilityRole="alert">
          <AppText style={{ color: colors.danger }}>{t(problem, { max: problemLimit(problem) })}</AppText>
        </View>
      )}
      <Button variant="primary" onPress={() => (correct.isPending ? undefined : send())}>
        {t('hse.correctForm.send')}
      </Button>
      <Button onPress={() => setOpen(false)}>{t('hse.correctForm.close')}</Button>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
