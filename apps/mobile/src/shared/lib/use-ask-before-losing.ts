import { usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useId, useState } from 'react';
import { Alert } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useMounted } from './use-mounted';

/**
 * Asks before what is typed is lost, « back » included — the button or the
 * gesture; runs `then` at once when nothing is typed. The session's end is no
 * « back »: it goes at once. `words`: where the four phrases are.
 */
export function useAskBeforeLosing(typed: boolean, words: string): (then: () => void) => void {
  const { t } = useI18n();
  // The window outlives the screen: answered once it is gone, there is nothing left to leave.
  const mounted = useMounted();
  const ask = (then: () => void) => {
    if (!typed) {
      then();
      return;
    }
    Alert.alert(t(`${words}.title`), t(`${words}.said`), [
      { text: t(`${words}.stay`), style: 'cancel' },
      { text: t(`${words}.go`), style: 'destructive', onPress: () => (mounted.current ? then() : undefined) },
    ]);
  };
  usePreventRemove(typed, ({ repeat }) => ask(repeat));
  return ask;
}

export type SayTyped = (form: string, typed: boolean) => void;

/** For a screen of several forms: whether any of them holds something typed. */
export function useTypedForms(): [typed: boolean, say: SayTyped] {
  const [forms, setForms] = useState<readonly string[]>([]);
  const say = useCallback<SayTyped>((form, typed) => setForms((current) => (current.includes(form) === typed ? current : typed ? [...current, form] : current.filter((one) => one !== form))), []);
  return [forms.length > 0, say];
}

/** A form says whether it holds something typed; gone, it holds nothing. */
export function useSayTyped(typed: boolean, say: SayTyped): void {
  const form = useId();
  useEffect(() => {
    say(form, typed);
    return () => say(form, false);
  }, [say, form, typed]);
}
