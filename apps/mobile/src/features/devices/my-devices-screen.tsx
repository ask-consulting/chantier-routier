import type { ISessionDevice } from '@chantia/shared';
import { ApiError } from '@chantia/shared';
import { perhapsDone } from '@/shared/api/http-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { usePendingWrites } from '@/shared/offline/outbox';
import { space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { fetchDevices, MY_DEVICES_KEY, signOutDevice, signOutOtherDevices } from './api';

/** What is being confirmed: one device, or all the others. */
type Asked = { kind: 'one'; id: string } | { kind: 'others' } | null;

/**
 * « Mes appareils »: where the person is signed in, in every company — and
 * signing a device out, or all the others, after a confirmation in place.
 * The device is named from the closed list the API gives, never from what the
 * device said. Signing this phone out is signing out: everything of the
 * session leaves it, the cache with it.
 */
export function MyDevicesScreen() {
  const { t, relativeTime } = useI18n();
  const colors = useColors();
  const { signOut } = useSession();
  // Signing this phone out loses what is not sent yet: said before, as the menu does.
  const unsent = usePendingWrites();
  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: MY_DEVICES_KEY, queryFn: fetchDevices });
  const [asked, setAsked] = useState<Asked>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  // After a failure too: a 404 means the device was already gone.
  const settled = () => queryClient.invalidateQueries({ queryKey: MY_DEVICES_KEY });
  const failed = (error: unknown) =>
    setFailure(t(perhapsDone(error) ? 'devices.noAnswer' : error instanceof ApiError && error.status === 429 ? 'devices.tooMany' : 'devices.actionFailed'));
  const one = useMutation({ mutationFn: signOutDevice, onSettled: settled });
  const others = useMutation({ mutationFn: signOutOtherDevices, onSettled: settled });

  const name = (device: ISessionDevice) => {
    const client = device.client ? t(`devices.client.${device.client}`) : null;
    const system = device.system ? t(`devices.system.${device.system}`) : null;
    if (client && system) {
      return t('devices.onSystem', { client, system });
    }
    return client ?? system ?? t('devices.unknown');
  };
  // Counted from when the list was read: what it says was true then.
  // Never « in » some time: a date ahead of the phone's clock reads as now.
  const ago = (iso: string) => relativeTime(Math.max(0, (devices.dataUpdatedAt - new Date(iso).getTime()) / 60_000));

  const confirm = async () => {
    const what = asked;
    setAsked(null);
    setFailure(null);
    try {
      if (what?.kind === 'others') {
        await others.mutateAsync();
      } else if (what?.kind === 'one') {
        if (devices.data?.find((device) => device.id === what.id)?.current) {
          // This phone: the ordinary sign-out, which ends the session at the
          // API itself — what must stop stops first, everything of it leaves.
          setSigningOut(true);
          await signOut();
        } else {
          await one.mutateAsync(what.id);
        }
      }
    } catch (error) {
      failed(error);
    }
  };

  const pending = one.isPending || others.isPending || signingOut;
  const list = devices.data ?? [];

  const confirmation = (body: string) => (
    <View style={{ gap: space.sm }} testID="confirmation">
      <AppText variant="small">{body}</AppText>
      <View style={styles.row}>
        <Button variant="secondary" onPress={() => setAsked(null)}>
          {t('devices.cancel')}
        </Button>
        <Button variant="primary" disabled={pending} onPress={() => void confirm()}>
          {t('devices.confirm')}
        </Button>
      </View>
    </View>
  );

  return (
    <Screen>
      <AppText variant="muted">{t('devices.intro')}</AppText>
      {failure && (
        <View accessibilityRole="alert">
          <AppText variant="small" style={{ color: colors.danger }}>
            {failure}
          </AppText>
        </View>
      )}
      {devices.isPending ? null : devices.isError ? (
        <AppText style={{ color: colors.danger }}>{t('devices.error')}</AppText>
      ) : (
        <>
          {list.map((device) => (
            <Card key={device.id} style={{ padding: space.md, gap: space.xs }}>
              <View style={styles.row}>
                <AppText style={{ fontWeight: '700', flexShrink: 1 }}>{name(device)}</AppText>
                {device.current && <Badge tone="info">{t('devices.current')}</Badge>}
              </View>
              <AppText variant="muted">{device.organizationName}</AppText>
              <AppText variant="small">
                {t('devices.since', { when: ago(device.since) })} · {t('devices.lastActive', { when: ago(device.lastActiveAt) })}
              </AppText>
              {asked?.kind === 'one' && asked.id === device.id ? (
                confirmation(device.current
                    ? unsent > 0
                      ? t('devices.confirmCurrentUnsent', { count: unsent })
                      : t('devices.confirmCurrentBody')
                     : t('devices.confirmOneBody', { device: name(device) }))
              ) : (
                <Button variant="secondary" disabled={pending} accessibilityLabel={t('devices.signOutNamed', { device: name(device) })} onPress={() => setAsked({ kind: 'one', id: device.id })}>
                  {t('devices.signOutOne')}
                </Button>
              )}
            </Card>
          ))}
          {list.some((device) => !device.current) ? (
            asked?.kind === 'others' ? (
              <Card style={{ padding: space.md }}>{confirmation(t('devices.confirmOthersBody'))}</Card>
            ) : (
              <Button variant="secondary" disabled={pending} onPress={() => setAsked({ kind: 'others' })}>
                {t('devices.signOutOthers')}
              </Button>
            )
          ) : (
            <AppText variant="muted">{t('devices.empty')}</AppText>
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
});
