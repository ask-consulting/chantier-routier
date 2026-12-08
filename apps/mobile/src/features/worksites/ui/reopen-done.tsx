import { PROGRESS_REASON_MAX } from '@chantia/shared';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button } from '@/shared/ui/kit';
import { reopenTask } from '../api';
import { reopenError, type ProgressLine } from '../model/progress';

/**
 * Reopening a line marked done (docs/27): online only, never queued nor kept,
 * with a reason — shown only to whoever holds `progress:reopen` on this
 * worksite. Based on the latest event read online: from a copy kept on the
 * phone, the plan is read again before the reason is asked.
 */
export function ReopenDone({
  line,
  online,
  fresh,
  readAgain,
  onSettled,
}: {
  line: ProgressLine;
  online: boolean;
  /** The plan shown is the API's, not a copy kept on the phone. */
  fresh: boolean;
  /** Reads the plan again; true once what is shown is the API's. */
  readAgain: () => Promise<boolean>;
  onSettled: (key: string) => void;
}) {
  const { t } = useI18n();
  const colors = useColors();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // Two presses before the button shows as disabled: one call only.
  const sending = useRef(false);
  const trimmed = reason.trim();

  async function ask() {
    setBusy(true);
    try {
      if (fresh || (await readAgain())) {
        setAsking(true);
      } else {
        onSettled('progress.errors.failed');
      }
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (sending.current) {
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      await reopenTask(line.id, { reason: trimmed, basedOn: line.completionId ?? null });
      onSettled('progress.reopened');
    } catch (error) {
      onSettled(`progress.reopenErrors.${reopenError(error)}`);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!online) {
    return <AppText variant="small">{t('progress.reopenOnline')}</AppText>;
  }
  if (!asking) {
    return (
      <Button accessibilityLabel={t('progress.reopenNamed', { task: line.label })} disabled={busy} onPress={() => void ask()}>
        {t('progress.reopen')}
      </Button>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      <TextInput
        accessibilityLabel={t('progress.reopenReason')}
        placeholder={t('progress.reopenReason')}
        placeholderTextColor={colors.fgMuted}
        value={reason}
        onChangeText={(value) => setReason(value.slice(0, PROGRESS_REASON_MAX))}
        maxLength={PROGRESS_REASON_MAX}
        multiline
        editable={!busy}
        style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
      />
      <View style={styles.row}>
        <Button onPress={() => setAsking(false)} disabled={busy}>
          {t('progress.keep')}
        </Button>
        <Button variant="primary" accessibilityLabel={t('progress.reopenNamed', { task: line.label })} disabled={busy || trimmed === ''} onPress={() => void send()}>
          {t('progress.reopen')}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, minHeight: 64, textAlignVertical: 'top' },
});
