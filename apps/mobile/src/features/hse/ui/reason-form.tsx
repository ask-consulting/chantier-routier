import { HSE_LIMITS } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useSayTyped, type SayTyped } from '@/shared/lib/use-ask-before-losing';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button } from '@/shared/ui/kit';
import { refusalKey, type HseForm } from '../model/refusal';
import type { useHseWrite } from '../queries';

/**
 * What is done with a reason and nothing else (docs/36 §2.3, §5): cancelling a
 * report, withdrawing an action, closing an accident. Sent online — nothing
 * waits on the phone. A refusal leaves what was typed.
 */
export function ReasonForm({ form, write, onTyped }: { form: HseForm; write: ReturnType<typeof useHseWrite<{ reason: string }>>; onTyped: SayTyped }) {
  const { t } = useI18n();
  const colors = useColors();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // Sent and taken: nothing to lose any more, even before the list is read again.
  useSayTyped(asking && reason.trim() !== '' && !write.isSuccess, onTyped);
  if (!asking) {
    return <Button onPress={() => setAsking(true)}>{t(`hse.${form}.open`)}</Button>;
  }
  const send = () => {
    if (reason.trim() === '') {
      setProblem('hse.reasonRequired');
      return;
    }
    setProblem(null);
    // 409: changed by another in between — the list, read again, shows how it stands.
    write.mutate({ reason: reason.trim() }, { onError: (error) => setProblem(refusalKey(error, form)) });
  };
  return (
    <View style={{ gap: space.sm }}>
      <AppText variant="muted">{t(`hse.${form}.explain`)}</AppText>
      <TextInput
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={HSE_LIMITS.reasonMax}
        accessibilityLabel={t(`hse.${form}.reason`)}
        placeholder={t(`hse.${form}.reason`)}
        placeholderTextColor={colors.fgSubtle}
        style={[styles.field, { borderColor: colors.border, color: colors.fg, backgroundColor: colors.surfaceRaised }]}
      />
      {problem && (
        <View accessibilityRole="alert">
          <AppText style={{ color: colors.danger }}>{t(problem, { max: HSE_LIMITS.reasonMax })}</AppText>
        </View>
      )}
      <Button variant="primary" onPress={() => (write.isPending ? undefined : send())}>
        {t(`hse.${form}.confirm`)}
      </Button>
      <Button
        onPress={() => {
          setReason('');
          setProblem(null);
          setAsking(false);
        }}
      >
        {t(`hse.${form}.keep`)}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, minHeight: 72 },
});
