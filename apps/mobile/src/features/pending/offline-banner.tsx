import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, View } from 'react-native';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { usePendingWrites } from '@/shared/offline/outbox';
import { usePendingRows } from '@/shared/offline/pending-rows';
import { space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText } from '@/shared/ui/kit';
import { useShownOnTop } from '@/shared/ui/top-banners';

/** How long the network must stay down, or back, before the banner says so: a flicker is not news. */
export const SETTLE_MS = 2000;

/** The network as the banner tells it: a change said only once it has held for `SETTLE_MS`. */
function useSettledOnline(): boolean {
  const online = useOnline();
  const [settled, setSettled] = useState(online);
  useEffect(() => {
    if (online === settled) {
      return;
    }
    const timer = setTimeout(() => setSettled(online), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [online, settled]);
  return settled;
}

/**
 * Above every screen of the account (docs/23): offline, that it is — and how
 * many writes wait on the phone; online, the writes to take up again. Nothing
 * when there is nothing to say. Below the status bar, never over a screen's
 * header: the screens move down, nothing of theirs is hidden. Reads only what
 * the queues already publish: nothing kept, nothing asked. The status bar's
 * margin is `TopBanners`', taken once for all the banners above.
 */
export function OfflineBanner() {
  const { t } = useI18n();
  const colors = useColors();
  const online = useSettledOnline();
  const waiting = usePendingWrites();
  const toRedo = usePendingRows().filter((row) => row.state.kind === 'refused' || row.state.kind === 'photoLost').length;

  // Said aloud once when the network is lost or back — after it has settled.
  const said = useRef(online);
  useEffect(() => {
    if (said.current !== online) {
      said.current = online;
      AccessibilityInfo.announceForAccessibility(t(online ? 'offlineBanner.back' : 'offlineBanner.offline'));
    }
  }, [online, t]);

  const parts = [
    online ? null : waiting > 0 ? t('offlineBanner.offlineWaiting', { count: waiting }) : t('offlineBanner.offline'),
    toRedo > 0 ? t('offlineBanner.toRedo', { count: toRedo }) : null,
  ].filter((part): part is string => part !== null);
  useShownOnTop(parts.length > 0);
  if (parts.length === 0) {
    return null;
  }
  const opens = waiting + toRedo > 0;
  const line = parts.join(' · ');
  return (
    <View testID="offline-banner" style={{ backgroundColor: colors.signalSubtle, borderBottomColor: colors.signal, borderBottomWidth: 1 }}>
      <Pressable
        accessibilityRole={opens ? 'link' : 'text'}
        accessibilityLabel={opens ? `${line}, ${t('offlineBanner.see')}` : line}
        accessibilityLiveRegion="polite"
        disabled={!opens}
        onPress={() => router.push('/pending')}
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm }}
      >
        <AppText style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '600', flexShrink: 1 }}>{line}</AppText>
        {opens ? <AppText style={{ color: colors.signalOnSubtle, fontSize: text.sm, fontWeight: '700', textDecorationLine: 'underline' }}>{t('offlineBanner.see')}</AppText> : null}
      </Pressable>
    </View>
  );
}
