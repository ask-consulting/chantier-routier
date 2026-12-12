import { Locale } from '@chantia/shared';
import { MY_REIMBURSEMENTS_READY } from '@/features/reimbursements/ready';
import { useMutation } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { ChevronRight, TriangleAlert } from 'lucide-react-native';
import { useState } from 'react';
import { I18nManager, Pressable, StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Avatar, Card, Chip, Screen } from '@/shared/ui/kit';
import { updateLocale } from '../api';

/** Each language named in itself: whoever cannot read the current one finds theirs. */
const LANGUAGES: readonly { locale: Locale; name: string }[] = [
  { locale: Locale.FRENCH, name: 'Français' },
  { locale: Locale.ARABIC, name: 'العربية' },
];

/**
 * Paramètres › Moi: the profile (read only — an administrator changes the
 * name), the language, the password, and « Mes appareils ».
 *
 * The language is the account's: the API stores it first, and only then does
 * the app speak it — turning right to left through the reload that exists.
 * Refused, the language stays as it was, and says so.
 */
export function SettingsScreen() {
  const { user, meChanged } = useSession();
  const { t, locale } = useI18n();
  const colors = useColors();
  const [failed, setFailed] = useState(false);
  const language = useMutation({
    mutationFn: updateLocale,
    onMutate: () => setFailed(false),
    onSuccess: (me) => meChanged(me),
    onError: () => setFailed(true),
  });
  const name = user ? `${user.firstName} ${user.lastName}`.trim() : '';

  const link = (label: string, href: Href) => (
    <Pressable accessibilityRole="link" onPress={() => router.push(href)} style={styles.between}>
      <AppText>{label}</AppText>
      {/* Points forward in the reading direction: flipped right to left. */}
      <ChevronRight size={18} color={colors.fgMuted} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
    </Pressable>
  );

  return (
    <Screen>
      <Card style={styles.me}>
        <Avatar name={name} tone="info" size="lg" decorative />
        <View style={{ flexShrink: 1 }}>
          <AppText variant="title">{name}</AppText>
          <AppText variant="muted" numberOfLines={1}>
            {user?.email ?? ''}
          </AppText>
        </View>
      </Card>
      <AppText variant="small">{t('settings.profileReadOnly')}</AppText>

      <Card style={{ padding: space.lg, gap: space.sm }}>
        <AppText variant="title">{t('settings.language')}</AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {LANGUAGES.map((choice) => (
            <Chip
              key={choice.locale}
              on={choice.locale === locale}
              label={choice.name}
              onPress={() => {
                if (choice.locale !== locale && !language.isPending) {
                  language.mutate(choice.locale);
                }
              }}
            />
          ))}
        </View>
        {/* A warning, never a success nor an error: nothing is stopped, the language is only not kept on the account — as the web (#703). Worded at rendering. */}
        {failed && (
          <View accessibilityRole="alert" testID="language-failed" style={[styles.warning, { backgroundColor: colors.signalSubtle, borderColor: colors.signal }]}>
            <TriangleAlert size={16} color={colors.signalOnSubtle} />
            <AppText variant="small" style={{ color: colors.signalOnSubtle, flexShrink: 1 }}>
              {t('settings.languageFailed')}
            </AppText>
          </View>
        )}
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        {link(t('settings.password.title'), '/settings/password')}
        {link(t('screens.devices'), '/devices')}
        {MY_REIMBURSEMENTS_READY ? link(t('screens.myReimbursements'), '/my-reimbursements') : null}
        {/* Always offered, behind no flag: what the app does with one's data. */}
        {link(t('screens.privacy'), '/settings/privacy')}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  warning: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: 1, borderRadius: radius.control, padding: space.sm },
  me: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
});
