import * as Linking from 'expo-linking';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { keptSaid } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useNotKnown } from '@/features/session/ui/not-known';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Notice, Screen } from '@/shared/ui/kit';
import { mailLink, telLink, type Contact } from '../model';
import { useClientContacts, useSeesClientContacts } from '../queries';
import { forgetContacts } from '../storage';

/** A name or a text from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * Whom to call at the worksite's client — read only, kept on the phone to
 * call from a site without network (7 days, per account). Never its billing
 * address. Editing a client stays on the web, under `client:manage`.
 */
export function ClientContactsScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const sees = useSeesClientContacts(worksiteId);
  const read = useClientContacts(accountId, worksiteId, sees);
  const notKnown = useNotKnown();
  const known = notKnown === null;
  useEffect(() => {
    // The right gone since: what was kept for this worksite goes with it.
    if (known && !sees && accountId) {
      void forgetContacts(accountId, worksiteId);
    }
  }, [known, sees, accountId, worksiteId]);
  if (notKnown) {
    return notKnown;
  }
  if (!sees) {
    return (
      <Screen>
        <AppText>{t('clientContacts.noAccess')}</AppText>
      </Screen>
    );
  }
  const value = read.data?.value;
  return (
    <Screen>
      <AppText variant="title">{t('clientContacts.title')}</AppText>
      {read.data?.keptAt != null && <Notice>{keptSaid(t, 'clientContacts', read.data.keptAt, locale)}</Notice>}
      {!value ? (
        <View style={{ gap: space.sm }}>
          <AppText variant="muted">{t(read.isError ? 'clientContacts.failed' : 'clientContacts.loading')}</AppText>
          {read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        </View>
      ) : value.clientName === null ? (
        <AppText variant="muted">{t('clientContacts.noClient')}</AppText>
      ) : (
        <>
          <AppText style={{ fontWeight: '700' }}>{isolate(value.clientName)}</AppText>
          {value.contacts.length === 0 ? (
            <AppText variant="muted">{t('clientContacts.none')}</AppText>
          ) : (
            value.contacts.map((contact) => <ContactCard key={contact.id} contact={contact} />)
          )}
        </>
      )}
    </Screen>
  );
}

function ContactCard({ contact }: { contact: Contact }) {
  const { t } = useI18n();
  const name = isolate(contact.name);
  const phones = [
    ['mobile', contact.mobilePhone],
    ['landline', contact.landlinePhone],
  ] as const;
  const mail = contact.email === null ? null : mailLink(contact.email);
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <AppText style={{ fontWeight: '700', flexShrink: 1 }}>{name}</AppText>
        {contact.isPrimary && <Badge>{t('clientContacts.primary')}</Badge>}
      </View>
      {contact.position !== null && <AppText variant="muted">{isolate(contact.position)}</AppText>}
      {phones.map(([kind, phone]) => {
        const link = phone === null ? null : telLink(phone);
        return phone === null ? null : (
          <View key={kind} style={styles.line}>
            <AppText variant="muted">{t(`clientContacts.${kind}`, { number: isolate(phone) })}</AppText>
            {link !== null && (
              <Button accessibilityRole="link" accessibilityLabel={t(`clientContacts.call.${kind}`, { name })} onPress={() => void Linking.openURL(link)}>
                {t('clientContacts.call.label')}
              </Button>
            )}
          </View>
        );
      })}
      {contact.email !== null && (
        <View style={styles.line}>
          <AppText variant="muted">{isolate(contact.email)}</AppText>
          {mail !== null && (
            <Button accessibilityRole="link" accessibilityLabel={t('clientContacts.write.a11y', { name })} onPress={() => void Linking.openURL(mail)}>
              {t('clientContacts.write.label')}
            </Button>
          )}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.xs },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  line: { gap: space.xs },
});
