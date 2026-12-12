'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { HseEventKind, HseSeverity, Permission, type IHseAction, type IHseEvent } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { formatDate } from '@/shared/lib/format';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { Alert, Badge, Button, Card, CardBody, EmptyState, Skeleton } from '@/shared/ui';
import { fetchHsePhotoLink } from '../api/hse.api';
import { useHseEvents, useMarkHseActionDone } from '../api/hse.queries';
import { closable, correctable, hseRefusals, isolate } from '../model/hse-form';
import { HseActionForm } from './hse-action-form';
import { HseCancelForm } from './hse-cancel-form';
import { HseCloseForm } from './hse-close-form';
import { HseReportForm } from './hse-report-form';

/** A severity this screen knows: one sent by a newer API is left out, never shown as a raw key. */
const SEVERITIES: readonly string[] = Object.values(HseSeverity);

export const when = (iso: string, locale: Locale) =>
  // Latin digits and 24 h in Arabic too, as every date of the app (`intlLocale`).
  new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(new Date(iso));

/**
 * A worksite's safety reports (docs/36 §5): under `hse:read`, all of them,
 * with the hurt named and the photos; with `hse:report` alone, the caller's
 * own — no name, the photos counted, and of a correction the day alone.
 * The screen shows what the API sends, nothing guessed: a field it withholds
 * (`null`) is left out, never filled with « 0 » or « nobody ».
 */
export function HseEvents({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('hse');
  const reports = usePermission(Permission.HSE_REPORT, worksiteId);
  const reads = usePermission(Permission.HSE_READ, worksiteId);
  const manages = usePermission(Permission.HSE_MANAGE, worksiteId);
  const events = useHseEvents(worksiteId, reports || reads);
  const [reporting, setReporting] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);

  if (!reports && !reads) {
    return <EmptyState title={t('noAccess')} description={t('noAccessDescription')} />;
  }
  return (
    <div className="flex flex-col gap-section">
      {!reads && <p className="text-sm text-fg-muted">{t('ownOnly')}</p>}
      {reports &&
        (reporting ? (
          <Card>
            <CardBody>
              <HseReportForm worksiteId={worksiteId} onDone={() => setReporting(false)} />
            </CardBody>
          </Card>
        ) : (
          <div>
            <Button variant="primary" onClick={() => setReporting(true)}>
              {t('report')}
            </Button>
          </div>
        ))}
      {events.isPending ? (
        <Skeleton className="h-32" />
      ) : events.isError ? (
        <Alert tone="danger">{t(events.error instanceof ApiError && events.error.status === 403 ? 'forbidden' : 'loadError')}</Alert>
      ) : events.data.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      ) : (
        <ul className="flex flex-col gap-2">
          {events.data.map((event) => (
            <li key={event.id}>
              <HseEventRow
                worksiteId={worksiteId}
                manages={manages}
                event={event}
                open={opened === event.id}
                onToggle={() => setOpened(opened === event.id ? null : event.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HseEventRow({
  worksiteId,
  manages,
  event,
  open,
  onToggle,
}: {
  worksiteId: string;
  /** `hse:manage` on this worksite: correct a report read whole, cancel one. */
  manages: boolean;
  event: IHseEvent;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('hse');
  const locale = useLocale() as Locale;
  const [acting, setActing] = useState<'correct' | 'cancel' | 'action' | 'close' | null>(null);
  // A resend the API already had: said once, the action being in the list read again.
  const [replayed, setReplayed] = useState(false);
  const detailId = `hse-${event.id}`;
  return (
    <Card>
      <button type="button" className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-start" aria-expanded={open} aria-controls={detailId} onClick={onToggle}>
        <Badge tone={event.kind === HseEventKind.ACCIDENT ? 'danger' : 'signal'}>{t(`kind.${event.kind}`)}</Badge>
        <span className="font-medium">{when(event.occurredAt, locale)}</span>
        {event.place && (
          <span className="text-sm text-fg-muted">
            <bdi>{event.place}</bdi>
          </span>
        )}
        {event.severity && SEVERITIES.includes(event.severity) && <Badge tone="neutral">{t(`severity.${event.severity}`)}</Badge>}
        {event.cancelled ? <Badge tone="neutral">{t('cancelled')}</Badge> : <Badge tone={event.state === 'open' ? 'info' : 'success'}>{t(`state.${event.state}`)}</Badge>}
      </button>
      {open && (
        <CardBody id={detailId} className="flex flex-col gap-3 border-t text-sm">
          {event.description === null ? (
            <p className="text-fg-muted">{t('anonymised')}</p>
          ) : (
            <p className="whitespace-pre-wrap" dir="auto">
              {event.description}
            </p>
          )}
          {/* Named under hse:read only (docs/36 §5, point 2): withheld, nothing is said in their place. */}
          {event.victims && event.victims.length > 0 && (
            <p>
              {t('victims')}{' '}
              {event.victims.map((victim, index) => (
                <span key={victim.workerId}>
                  {index > 0 && t('victimSeparator')}
                  <bdi>{victim.name}</bdi>
                </span>
              ))}
            </p>
          )}
          {event.immediateActions && (
            <p>
              {t('immediateActions')} <bdi className="whitespace-pre-wrap">{event.immediateActions}</bdi>
            </p>
          )}
          {/* The photos are counted for all; opened under hse:read only (`photos` given), each on its own route (HSE-3). */}
          {event.photoCount > 0 && <p>{t('photos', { count: event.photoCount })}</p>}
          {event.photos && event.photos.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {event.photos.map((photo, index) => (
                <li key={photo.id}>
                  <HsePhotoLink worksiteId={worksiteId} eventId={event.id} fileId={photo.id} number={index + 1} />
                </li>
              ))}
            </ul>
          )}
          <p className="text-fg-muted">
            {event.reportedByLabel
              ? t('reportedBy', { name: isolate(event.reportedByLabel), date: when(event.reportedAt, locale) })
              : t('reportedNoAuthor', { date: when(event.reportedAt, locale) })}
          </p>
          {event.cancelled && (
            <p className="text-fg-muted">
              {t('cancelledOn', { date: formatDate(event.cancelled.at, locale) })}
              {event.cancelled.reason && (
                <>
                  {' '}
                  <bdi>{event.cancelled.reason}</bdi>
                </>
              )}
            </p>
          )}
          {event.closing && (
            <p className="text-fg-muted">
              {t('closedOn', { date: formatDate(event.closing.at, locale) })}
              {/* Why, under hse:read only, as a correction's. */}
              {event.closing.reason && (
                <>
                  {' '}
                  <bdi>{event.closing.reason}</bdi>
                </>
              )}
            </p>
          )}
          {event.corrections.length > 0 && (
            <ul className="flex flex-col gap-1 text-fg-muted">
              {event.corrections.map((correction, index) => (
                // Two corrections may share an instant: the place in the list keeps each its own.
                <li key={`${correction.at}-${index}`}>
                  {t('correctedOn', { date: formatDate(correction.at, locale) })}
                  {/* Why, under hse:read only: the author sees the day alone (docs/36 §7.1). */}
                  {correction.reason && (
                    <>
                      {' '}
                      <bdi>{correction.reason}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {event.actions.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="font-medium">{t('actions')}</h3>
              <ul className="flex flex-col gap-1">
                {event.actions.map((action) => (
                  <li key={action.id} className="flex flex-wrap items-center gap-2">
                    <Badge tone={action.doneAt ? 'success' : 'neutral'}>{t(action.doneAt ? 'actionDone' : 'actionOpen')}</Badge>
                    {/* Emptied at the end of its keeping: said so, never a blank (docs/36 §8). */}
                    {action.text === null ? <span className="text-fg-muted">{t('anonymised')}</span> : <bdi>{action.text}</bdi>}
                    {action.ownerLabel && <span className="text-fg-muted">{t('actionOwner', { name: isolate(action.ownerLabel) })}</span>}
                    {action.dueOn && <span className="text-fg-muted">{t('actionDue', { date: formatDate(action.dueOn, locale) })}</span>}
                    {action.doneAt && (
                      <span className="text-fg-muted">
                        {action.doneByLabel === null
                          ? t('actionDoneOn', { date: formatDate(action.doneAt, locale) })
                          : t('actionDoneBy', { name: isolate(action.doneByLabel), date: formatDate(action.doneAt, locale) })}
                      </span>
                    )}
                    {manages && event.cancelled === null && action.doneAt === null && <MarkDone worksiteId={worksiteId} eventId={event.id} action={action} />}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {manages && event.cancelled === null && acting === null && (
            <div className="flex flex-wrap gap-2">
              {correctable(event) && (
                <Button variant="secondary" onClick={() => setActing('correct')}>
                  {t('correct')}
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => {
                  setReplayed(false);
                  setActing('action');
                }}
              >
                {t('addAction')}
              </Button>
              {closable(event) && (
                <Button variant="secondary" onClick={() => setActing('close')}>
                  {t('closeWithoutAction')}
                </Button>
              )}
              <Button variant="secondary" onClick={() => setActing('cancel')}>
                {t('cancelReport')}
              </Button>
            </div>
          )}
          {replayed && <Alert tone="info">{t('actionReplayed')}</Alert>}
          {acting === 'action' && (
            <HseActionForm
              worksiteId={worksiteId}
              event={event}
              onDone={(again) => {
                setActing(null);
                setReplayed(again === true);
              }}
            />
          )}
          {acting === 'close' && <HseCloseForm worksiteId={worksiteId} event={event} onDone={() => setActing(null)} />}
          {acting === 'correct' && <HseReportForm worksiteId={worksiteId} correcting={event} onDone={() => setActing(null)} />}
          {acting === 'cancel' && <HseCancelForm worksiteId={worksiteId} event={event} onDone={() => setActing(null)} />}
        </CardBody>
      )}
    </Card>
  );
}

/** An action marked done, once: done already by someone else, said, and the list read again. */
function MarkDone({ worksiteId, eventId, action }: { worksiteId: string; eventId: string; action: IHseAction }) {
  const t = useTranslations('hse');
  const done = useMarkHseActionDone(worksiteId, eventId);
  const key = hseRefusals(done.error)[0]?.key;
  return (
    <>
      <Button variant="secondary" size="sm" loading={done.isPending} onClick={() => done.mutate(action.id)}>
        {t('markDone')}
      </Button>
      {done.isError && <span className="text-danger">{key ? t(`form.errors.${key}`) : t('form.failed')}</span>}
    </>
  );
}

/**
 * One of the report's photos, through a link the API signs for a few minutes:
 * asked for on the click, then offered as a link — opened by the person's own
 * click, so no popup blocker stands in the way. Never kept: past `expiresAt`
 * it goes, and the button asks for a new one (as a delivery note's photo).
 */
function HsePhotoLink({ worksiteId, eventId, fileId, number }: { worksiteId: string; eventId: string; fileId: string; number: number }) {
  const t = useTranslations('hse');
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [failed, setFailed] = useState<'gone' | 'retry' | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!link) {
      return undefined;
    }
    const timer = setTimeout(() => setLink(null), Math.max(0, Date.parse(link.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [link]);

  if (failed === 'gone') {
    return <span className="text-fg-muted">{t('photoGone', { number })}</span>;
  }
  if (link) {
    return (
      <a href={link.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">
        {t('openPhoto', { number })}
      </a>
    );
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      loading={pending}
      onClick={async () => {
        setPending(true);
        setFailed(null);
        try {
          setLink(await fetchHsePhotoLink(worksiteId, eventId, fileId));
        } catch (error) {
          // The API's one 404, whatever the reason: never which.
          setFailed(error instanceof ApiError && error.status === 404 ? 'gone' : 'retry');
        } finally {
          setPending(false);
        }
      }}
    >
      {failed === 'retry' ? t('photoFailed', { number }) : t('photo', { number })}
    </Button>
  );
}
