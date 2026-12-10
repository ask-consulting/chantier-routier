import * as Linking from 'expo-linking';
import { StyleSheet } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';

/** Where to write about one's data: the address the site sends from (to be confirmed by the PO). */
export const PRIVACY_CONTACT = 'contact@chantia.tn';

/** Each section's lines, in the order they are read: one message key each, under `privacy.<section>`. */
const SECTIONS = {
  reads: ['photos', 'position', 'account', 'entries', 'never'],
  goes: ['servers', 'mail', 'errors', 'company'],
  phone: ['token', 'pending', 'amounts'],
  kept: ['body'],
  rights: ['body'],
} as const;

/**
 * « Confidentialité »: what the app reads, where it goes, how long it is kept
 * and whom to write to — in words, for the person holding the phone. The
 * same facts as the stores' declarations (docs/32); its texts await the PO.
 */
export function PrivacyScreen() {
  const { t } = useI18n();
  return (
    <Screen>
      <AppText>{t('privacy.intro')}</AppText>
      {(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).map((section) => (
        <Card key={section} style={styles.card}>
          <AppText variant="title">{t(`privacy.${section}.title`)}</AppText>
          {SECTIONS[section].map((line) => (
            <AppText key={line}>{t(`privacy.${section}.${line}`)}</AppText>
          ))}
          {section === 'rights' ? (
            <Button accessibilityRole="link" onPress={() => void Linking.openURL(`mailto:${PRIVACY_CONTACT}`)}>
              {t('privacy.rights.write', { address: PRIVACY_CONTACT })}
            </Button>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
});
