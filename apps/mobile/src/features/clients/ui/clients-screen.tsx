import { Permission } from '@chantia/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { ContactCard } from '@/features/client-contacts/ui/client-contacts-screen';
import { useSession } from '@/features/session/session-provider';
import { useNotKnown } from '@/features/session/ui/not-known';
import { usePermission } from '@/features/session/use-permission';
import { NetworkError } from '@/shared/api/http-client';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Screen } from '@/shared/ui/kit';
import { useClient, useClients } from '../queries';

/** A name from the API, isolated: it never turns the sentence around it. */
const isolate = (name: string) => `\u2068${name}\u2069`;

/**
 * The company's clients, by name — read only, online only. A search is sent
 * when asked (the keyboard's « search »), not at every letter. Editing a
 * client stays on the web, under `client:manage`.
 */
export function ClientsScreen() {
  const { t } = useI18n();
  const colors = useColors();
  const { user } = useSession();
  const sees = usePermission(Permission.CLIENT_READ);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const read = useClients(user?.id ?? '', search, sees);
  const notKnown = useNotKnown();
  if (notKnown) {
    return notKnown;
  }
  if (!sees) {
    return (
      <Screen>
        <AppText>{t('clients.noAccess')}</AppText>
      </Screen>
    );
  }
  const rows = read.data?.pages.flatMap((page) => page.rows);
  return (
    <Screen>
      <AppText variant="title">{t('clients.title')}</AppText>
      <TextInput
        value={typed}
        onChangeText={setTyped}
        onSubmitEditing={() => setSearch(typed)}
        returnKeyType="search"
        accessibilityLabel={t('clients.search')}
        placeholder={t('clients.search')}
        placeholderTextColor={colors.fgSubtle}
        style={[styles.field, { borderColor: colors.border, color: colors.fg, backgroundColor: colors.surfaceRaised }]}
      />
      {!rows ? (
        <View style={{ gap: space.sm }}>
          <AppText variant="muted">{t(read.error instanceof NetworkError ? 'clients.onlineOnly' : read.isError ? 'clients.failed' : 'clients.loading')}</AppText>
          {read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        </View>
      ) : rows.length === 0 ? (
        <AppText variant="muted">{t(search.trim() ? 'clients.noMatch' : 'clients.none')}</AppText>
      ) : (
        <>
          {rows.map((row) => (
            <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={isolate(row.name)} onPress={() => router.push({ pathname: '/clients/[id]', params: { id: row.id } })}>
              <Card style={styles.row}>
                <AppText style={{ fontWeight: '700' }}>{isolate(row.name)}</AppText>
                <AppText variant="muted">{t(`clients.type.${row.type}`)}</AppText>
              </Card>
            </Pressable>
          ))}
          {read.hasNextPage && (
            <Button onPress={() => void read.fetchNextPage()}>{t(read.isFetchingNextPage ? 'clients.loading' : 'clients.more')}</Button>
          )}
        </>
      )}
    </Screen>
  );
}

/** One client: whom to call or write to. Online only — a worksite's client is kept by its own screen. */
export function ClientScreen({ clientId }: { clientId: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const sees = usePermission(Permission.CLIENT_READ);
  const read = useClient(user?.id ?? '', clientId, sees);
  const notKnown = useNotKnown();
  if (notKnown) {
    return notKnown;
  }
  if (!sees) {
    return (
      <Screen>
        <AppText>{t('clients.noAccess')}</AppText>
      </Screen>
    );
  }
  const value = read.data;
  return (
    <Screen>
      {!value ? (
        <View style={{ gap: space.sm }}>
          <AppText variant="muted">{t(read.error instanceof NetworkError ? 'clients.onlineOnly' : read.isError ? 'clients.failed' : 'clients.loading')}</AppText>
          {read.isError && <Button onPress={() => void read.refetch()}>{t('worksites.retry')}</Button>}
        </View>
      ) : (
        <>
          <AppText variant="title">{isolate(value.clientName ?? '')}</AppText>
          {value.contacts.length === 0 ? <AppText variant="muted">{t('clientContacts.none')}</AppText> : value.contacts.map((contact) => <ContactCard key={contact.id} contact={contact} />)}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md },
  row: { padding: space.lg, gap: space.xs },
});
