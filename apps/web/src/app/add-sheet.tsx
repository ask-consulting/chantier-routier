'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Dialog } from '@/shared/ui';
import { AttendanceIcon, DeliveryIcon, ExpenseIcon, PhotoIcon, WarningIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { ACTIVITY_FEED_READY } from '@/features/activity';

/**
 * The « + » sheet: every way to add something to a worksite, in one place.
 *
 * Two doors open it — the centre button of the phone's tab bar and the feed's
 * composer — so the sheet and its open state live here, above both, and each
 * door only calls `open()`. Neither feature learns that the other exists.
 *
 * **Three actions have a screen** — the roll call, a photo, an expense. A
 * delivery and a problem do not yet. They are listed anyway, marked « bientôt »
 * and disabled: the sheet shows where the product is going, and a disabled row
 * is honest where a link to a 404 would not be.
 */
interface AddSheetContextValue {
  open: () => void;
}

const AddSheetContext = createContext<AddSheetContextValue | null>(null);

export function useAddSheet(): AddSheetContextValue {
  const value = useContext(AddSheetContext);
  if (!value) {
    throw new Error('useAddSheet must be used inside <AddSheetProvider>');
  }
  return value;
}

/**
 * The actions with a screen. Each is a link: the sheet closes as the page opens.
 * « Photo » publishes to the demo feed, with no API behind it: left out once the
 * real feed is open (docs/26), until posts have their own API.
 */
const READY = [
  { key: 'attendance', href: '/team', Icon: AttendanceIcon, tone: 'bg-primary-subtle text-primary-on-subtle' },
  { key: 'photo', href: '/publish', Icon: PhotoIcon, tone: 'bg-success-subtle text-success-on-subtle' },
  { key: 'expense', href: '/expenses/new', Icon: ExpenseIcon, tone: 'bg-signal-subtle text-signal-on-subtle' },
] as const;

/** Listed so the sheet shows where the product is going; disabled until they have a screen. */
const SOON = [
  { key: 'delivery', Icon: DeliveryIcon, tone: 'bg-signal-subtle text-signal-on-subtle' },
  { key: 'problem', Icon: WarningIcon, tone: 'bg-danger-subtle text-danger-on-subtle' },
] as const;

const ROW = 'flex w-full items-center gap-3.5 rounded-surface px-1 py-2.5 text-start';
const DISC = 'grid size-11 shrink-0 place-items-center rounded-full';

export function AddSheetProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('addSheet');
  const [isOpen, setOpen] = useState(false);
  const open = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ open }), [open]);

  return (
    <AddSheetContext.Provider value={value}>
      {children}
      <Dialog open={isOpen} onClose={close} title={t('title')} closeLabel={t('close')} placement="bottom">
        <ul className="flex flex-col">
          {READY.filter(({ key }) => !(ACTIVITY_FEED_READY && key === 'photo')).map(({ key, href, Icon, tone }) => (
            <li key={key}>
              <Link href={href} onClick={close} className={cn(ROW, 'hover:bg-surface-muted')}>
                <span className={cn(DISC, tone)}>
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="flex flex-col">
                  <span className="font-semibold">{t(`${key}.label`)}</span>
                  <span className="text-sm text-fg-muted">{t(`${key}.hint`)}</span>
                </span>
              </Link>
            </li>
          ))}
          {SOON.map(({ key, Icon, tone }) => (
            <li key={key}>
              <button type="button" disabled className={cn(ROW, 'cursor-not-allowed')}>
                <span className={cn(DISC, tone, 'opacity-60')}>
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col opacity-60">
                  <span className="font-semibold">{t(`${key}.label`)}</span>
                  <span className="text-sm text-fg-muted">{t(`${key}.hint`)}</span>
                </span>
                <Badge>{t('soon')}</Badge>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </AddSheetContext.Provider>
  );
}
