import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { SwitchUndoneBanner, SwitchWaiting } from '@/features/session/ui/switch-waiting';
import { useSplashUntilKnown } from '@/features/session/use-splash-until-known';
import { I18nProvider, useI18n } from '@/shared/i18n/i18n-provider';
import { queryClient } from '@/shared/api/query-client';
import { AttendanceQueueProvider } from '@/features/attendance/offline/queue-provider';
import { DroppedTapsBanner } from '@/features/attendance/ui/dropped-banner';
import { DeliveryQueueProvider } from '@/features/deliveries/offline/queue-provider';
import { HseQueueProvider } from '@/features/hse/offline/queue-provider';
import { JournalQueueProvider } from '@/features/journal/offline/queue-provider';
import { QuantityQueueProvider } from '@/features/quantities/offline/queue-provider';
import { ConsumptionQueueProvider } from '@/features/consumptions/offline/queue-provider';
import { ControlQueueProvider } from '@/features/worksites/offline/control-queue-provider';
import { DoneQueueProvider } from '@/features/worksites/offline/done-queue-provider';
import { DroppedNotesBanner } from '@/features/journal/ui/dropped-banner';
import { DroppedReceptionsBanner } from '@/features/deliveries/ui/dropped-banner';
import { ExpenseQueueProvider } from '@/features/expenses/offline/queue-provider';
import { DroppedExpensesBanner } from '@/features/expenses/ui/dropped-banner';
import { EquipmentDayQueueProvider } from '@/features/equipment-day/offline/queue-provider';
import { DroppedEquipmentLogsBanner } from '@/features/equipment-day/ui/dropped-banner';
import { followTheNetwork } from '@/shared/api/online';
import type { SessionEnd } from '@/shared/api/session';
import { forgetExpired } from '@/shared/offline/device-store';
import { forgetExpiredPhotos, sweepPhotoCaches } from '@/shared/offline/photo-store';
import { resumeWrites, stopWrites } from '@/shared/offline/outbox';
import { sessionEnded, sessionSwitched } from '@/features/session/session-ends';
import { dark, light } from '@/shared/theme/tokens';
import { Notice } from '@/shared/ui/kit';
import { NotKeptBanner } from '@/shared/offline/not-kept-banner';
import { AppCover } from '@/shared/ui/app-cover';
import { TopBanners } from '@/shared/ui/top-banners';
import { OfflineBanner } from '@/features/pending/offline-banner';
import { SafeAreaProvider } from 'react-native-safe-area-context';

// The splash screen stays until the stored session is known: no blank frame,
// and no sign-in screen flashing before a session that is in fact restored.
void SplashScreen.preventAutoHideAsync();

// The cache follows the network; what the phone kept more than seven days ago goes.
followTheNetwork();
void forgetExpired();
forgetExpiredPhotos();
// Nothing is being taken yet: what the camera left when the app was killed goes.
sweepPhotoCaches();

/**
 * The app's frame: the five tabs, and what opens over them — the « + » sheet,
 * a worksite's page, and the screens the tabs lead to.
 *
 * React Navigation's own theme is fed Chantia's colours, so the headers and the
 * tab bar follow the phone's light or dark setting with the rest of the app.
 */
export default function RootLayout() {
  const scheme = useColorScheme();
  const colors = scheme === 'dark' ? dark : light;
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.primary,
      background: colors.surface,
      card: colors.surfaceRaised,
      text: colors.fg,
      border: colors.border,
    },
  };

  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <QueryClientProvider client={queryClient}>
        {/* Whenever the account changes, nothing the API answered for the previous one stays. */}
        <SessionProvider onEnded={ended} onSwitched={switched} onLeaving={stopWrites} onStayed={resumeWrites}>
          <AttendanceQueueProvider>
            <DeliveryQueueProvider>
              <ExpenseQueueProvider>
                <JournalQueueProvider>
                  <QuantityQueueProvider>
                    <ControlQueueProvider>
                      <ConsumptionQueueProvider>
                        <DoneQueueProvider>
                          <EquipmentDayQueueProvider>
                            <HseQueueProvider>
                              <Speaking>
                                <Screens />
                              </Speaking>
                            </HseQueueProvider>
                          </EquipmentDayQueueProvider>
                        </DoneQueueProvider>
                      </ConsumptionQueueProvider>
                    </ControlQueueProvider>
                  </QuantityQueueProvider>
                </JournalQueueProvider>
              </ExpenseQueueProvider>
            </DeliveryQueueProvider>
          </AttendanceQueueProvider>
        </SessionProvider>
      </QueryClientProvider>
      {/* Outside the session: the sign-in screen is covered as the others. */}
      <AppCover color={colors.surface} />
    </ThemeProvider>
  );
}

/**
 * Signed in, the app; signed out, the sign-in screen alone. The guards are
 * the session's: when it ends — signed out, expired, revoked — the protected
 * screens leave the navigation, history included, and nothing of the
 * previous account stays one « back » away. A screen not declared here is
 * under no guard: `test/guards/routes.spec.ts` refuses one.
 */
const clearCache = () => queryClient.clear();
const ended = (reason: SessionEnd, accountId: string | null) => sessionEnded(reason, accountId, clearCache);
const switched = (previousAccountId: string | null) => sessionSwitched(previousAccountId, clearCache);

/** The language of the account signed in — or of the phone — once the session is known. */
function Speaking({ children }: { children: React.ReactNode }) {
  const { status, user } = useSession();
  return (
    <I18nProvider accountLocale={user?.locale} known={status !== 'loading'}>
      {children}
    </I18nProvider>
  );
}

function Screens() {
  const { status, accountKey, switchWaiting } = useSession();
  const { ready, restartNeeded, t } = useI18n();
  useSplashUntilKnown(status, ready);
  if (status === 'loading' || !ready) {
    return null;
  }
  const signedIn = status === 'signed-in';
  if (signedIn && switchWaiting) {
    return <SwitchWaiting />;
  }
  return (
    <>
      {/* Below the status bar, once for them all — and nothing when none is shown. */}
      <TopBanners alsoShown={restartNeeded}>
        {/* The direction did not take after its one reload: said, never a reload loop. */}
        {restartNeeded && <Notice>{t('app.restartForLanguage')}</Notice>}
        {/* The network lost, the writes waiting or to take up again: said above every screen of the account. */}
        {signedIn && <OfflineBanner />}
        {signedIn && <SwitchUndoneBanner />}
        {/* Entries the phone could not keep: in memory only, until sent. */}
        {signedIn && <NotKeptBanner />}
        {/* Writes given up past seven days — taps of the roll call, receptions: said on every screen until read. */}
        {signedIn && <DroppedTapsBanner />}
        {signedIn && <DroppedReceptionsBanner />}
        {signedIn && <DroppedExpensesBanner />}
        {signedIn && <DroppedNotesBanner />}
        {signedIn && <DroppedEquipmentLogsBanner />}
      </TopBanners>
      {/* Measured from where it starts: below a banner, a screen's own top margin is not the status bar's again. */}
      <SafeAreaProvider>
        {/* Keyed on the account: a switch to another company starts the navigation afresh. */}
        <Stack key={accountKey}>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="sign-in" options={{ headerShown: false }} />
            {/* By chantia://invitation#<token> only — an invitation, never an action (PR4). */}
            <Stack.Screen name="invitation" options={{ title: t('screens.invitation'), headerBackTitle: t('screens.back') }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="worksites/[id]" options={{ headerShown: false }} />
            <Stack.Screen name="expense" options={{ title: t('screens.expense'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="delivery" options={{ title: t('screens.delivery'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="journal" options={{ title: t('screens.journal'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="day-report" options={{ title: t('screens.dayReport'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="journal-day" options={{ title: t('screens.journalDay'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="progress" options={{ title: t('screens.progress'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="quantities" options={{ title: t('screens.quantities'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="consumption" options={{ title: t('screens.consumption'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="equipment-day" options={{ title: t('screens.equipmentDay'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="direction" options={{ title: t('screens.direction'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="devices" options={{ title: t('screens.devices'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="my-reimbursements" options={{ title: t('screens.myReimbursements'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="pending" options={{ title: t('screens.pending'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="planning" options={{ title: t('screens.planning'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="contract" options={{ title: t('contract.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="clients/index" options={{ title: t('clients.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="clients/[id]" options={{ title: t('clients.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="client-contacts" options={{ title: t('clientContacts.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="measurements" options={{ title: t('measurements.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="measurement" options={{ title: t('measurements.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="site-costs" options={{ title: t('siteCosts.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="site-equipment" options={{ title: t('siteEquipment.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="site-materials" options={{ title: t('siteMaterials.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="hse" options={{ title: t('compose.problem.label'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="hse-events" options={{ title: t('hse.read.open'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="hse-talks" options={{ title: t('hse.talks.open'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="safety-talk" options={{ title: t('hse.talk.title'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="settings/index" options={{ title: t('screens.settings'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="settings/password" options={{ title: t('screens.password'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="settings/privacy" options={{ title: t('screens.privacy'), headerBackTitle: t('screens.back') }} />
            <Stack.Screen name="team/[id]" options={{ title: t('screens.member'), headerBackTitle: t('screens.team') }} />
            <Stack.Screen
              name="compose"
              options={{
                title: t('screens.add'),
                presentation: 'formSheet',
                sheetAllowedDetents: [0.6],
                sheetGrabberVisible: true,
                headerShown: false,
              }}
            />
          </Stack.Protected>
        </Stack>
      </SafeAreaProvider>
    </>
  );
}
