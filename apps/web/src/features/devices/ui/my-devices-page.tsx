'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { ISessionDevice } from '@chantia/shared';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, Skeleton } from '@/shared/ui';
import { DevicesIcon } from '@/shared/lib/icons';
import { formatDate, relativeTime } from '@/shared/lib/format';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { useSession } from '@/features/auth';
import { useMyDevices, useSignOutDevice, useSignOutOtherDevices } from '../api/devices.queries';

/** What is being confirmed: one device (maybe this one), or all the others. */
type Pending = { kind: 'one'; device: ISessionDevice } | { kind: 'others' } | null;

/**
 * « Mes appareils »: where the person is signed in, in every company — and
 * signing a device out, or all the others. The device is named from the closed
 * list the API gives (`client`, `system`), never from anything the device said.
 * Signing this device out is signing out: the session is ended here too.
 */
export function MyDevicesPage() {
  const t = useTranslations('devices');
  const tNav = useTranslations('settingsNav');
  const locale = useLocale() as Locale;
  const { signOut } = useSession();
  const devices = useMyDevices();
  const one = useSignOutDevice();
  const others = useSignOutOtherDevices();
  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // « il y a 2 min » stays true while the page is open: the clock moves every half-minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const name = (device: ISessionDevice) => {
    const client = device.client ? t(`client.${device.client}`) : null;
    const system = device.system ? t(`system.${device.system}`) : null;
    if (client && system) {
      return t('onSystem', { client, system });
    }
    return client ?? system ?? t('unknown');
  };
  const minutesSince = (iso: string) => (now - new Date(iso).getTime()) / 60_000;
  const failed = (error: unknown) =>
    setFailure(error instanceof ApiError && error.status === 429 ? t('tooMany') : t('actionFailed'));

  const confirm = async () => {
    if (!pending) {
      return;
    }
    setFailure(null);
    try {
      if (pending.kind === 'one' && pending.device.current) {
        // This browser's own session: a sign-out, the ordinary way — it ends
        // the session at the API and here. Never a DELETE first: the list
        // would be read again with a token just revoked, and the session end
        // as « expired » before the sign-out could say what it was.
        setPending(null);
        await signOut();
        return;
      }
      if (pending.kind === 'others') {
        await others.mutateAsync();
      } else {
        await one.mutateAsync(pending.device.id);
      }
      setPending(null);
    } catch (error) {
      setPending(null);
      failed(error);
    }
  };

  const list = devices.data ?? [];
  const hasOthers = list.some((device) => !device.current);

  return (
    <section className="flex max-w-2xl flex-col gap-section">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{tNav('entry.devices')}</h1>
        <p className="text-sm text-fg-muted">{t('intro')}</p>
      </header>

      {failure && <Alert tone="danger">{failure}</Alert>}

      {devices.isPending ? (
        <Skeleton className="h-32" />
      ) : devices.isError ? (
        <Alert tone="danger">{t('error')}</Alert>
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label={t('title')}>
            {list.map((device) => (
              <li key={device.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <DevicesIcon className="mt-0.5 size-5 shrink-0 text-fg-muted" aria-hidden />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {name(device)}
                        {device.current && <Badge>{t('current')}</Badge>}
                      </span>
                      <span className="text-sm text-fg-muted">{device.organizationName}</span>
                      <span className="text-xs text-fg-muted">
                        {t('since', { date: formatDate(device.since, locale) })} ·{' '}
                        {t('lastActive', { when: relativeTime(minutesSince(device.lastActiveAt), intlLocale(locale)) })}
                      </span>
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => setPending({ kind: 'one', device })}>
                    {t('signOutOne')}
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
          {hasOthers ? (
            <div>
              <Button variant="danger" onClick={() => setPending({ kind: 'others' })}>
                {t('signOutOthers')}
              </Button>
            </div>
          ) : (
            <EmptyState title={t('empty')} />
          )}
        </>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'others'
            ? t('confirmOthersTitle')
            : pending?.device.current
              ? t('confirmCurrentTitle')
              : t('confirmOneTitle')
        }
        description={
          pending?.kind === 'others'
            ? t('confirmOthersBody')
            : pending?.device.current
              ? t('confirmCurrentBody')
              : pending
                ? t('confirmOneBody', { device: name(pending.device) })
                : ''
        }
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        tone="danger"
        pending={one.isPending || others.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirm()}
      />
    </section>
  );
}
