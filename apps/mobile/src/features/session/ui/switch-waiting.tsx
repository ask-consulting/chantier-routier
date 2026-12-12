import { useEffect, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { retrySwitch } from '@/shared/api/session';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Screen } from '@/shared/ui/kit';
import { useSession } from '../session-provider';

/**
 * In place of every screen while a change of company has no answer: which
 * company the phone is in is not known, so nothing can be entered. Asked again
 * by itself; the person can ask at once, or sign out.
 */
export function SwitchWaiting() {
  const { t } = useI18n();
  const { signOut } = useSession();
  const [leaving, setLeaving] = useState(false);
  const message = t('companies.waiting');
  useEffect(() => AccessibilityInfo.announceForAccessibility(message), [message]);
  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: space.md, paddingVertical: space.xl }}>
        <AppText variant="title">{message}</AppText>
        <AppText variant="muted">{t('companies.waitingHint')}</AppText>
        <Button variant="primary" onPress={retrySwitch} disabled={leaving}>
          {t('companies.retry')}
        </Button>
        <Button
          disabled={leaving}
          onPress={() => {
            setLeaving(true);
            void signOut();
          }}
        >
          {t('menu.signOut')}
        </Button>
      </View>
    </Screen>
  );
}

/** The change of company was not made: said above every screen until read. */
export function SwitchUndoneBanner() {
  const { t } = useI18n();
  const { switchUndone, switchUndoneRead } = useSession();
  return switchUndone ? (
    <GivenUpBanner message={t('companies.undone')} understood={t('companies.understood')} onAcknowledge={switchUndoneRead} />
  ) : null;
}
