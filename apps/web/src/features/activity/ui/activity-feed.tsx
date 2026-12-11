'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { knownActivity, type IActivityItem } from '@chantia/shared';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Avatar, Button, Card, CardBody, CardHeader, CardTitle } from '@/shared/ui';
import { useActivity, useRefreshActivity } from '../api/activity.queries';
import { activityValues, dayLabel, messageKey, momentLabel, raisedUnit, type UnitLabel, groupDeliveries } from '../model/activity-text';

/**
 * What happened on the worksite, newest first (docs/26): the home page's feed.
 * The API says who may see what; the screen words each event from its kind
 * and its params — a kind it does not know yet, or params off the contract,
 * are skipped, never shown half (`knownActivity`). Read again on « Actualiser »
 * only: never by itself while someone reads.
 */
/**
 * Who did it: the account's name; « Chantia » for an event nobody signed. An
 * account named by nothing (an invitation with no name) says « an account »,
 * never a blank (provisional decision of the tech lead, 2026-12-11).
 */
function actorName(actor: IActivityItem['actor'], t: (key: 'system' | 'anAccount') => string): string {
  if (actor === null) {
    return t('system');
  }
  return actor.label.trim() === '' ? t('anAccount') : actor.label;
}

export function ActivityFeed({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('activity');
  const tUnits = useTranslations('materials.unitsCounted');
  // A material's unit in its own words, agreed with the number; a contract's, raised.
  const unitLabel: UnitLabel = (unit, count) => (tUnits.has(unit) ? tUnits(unit, { count }) : raisedUnit(unit));
  const locale = useLocale() as Locale;
  const feed = useActivity(worksiteId);
  const refresh = useRefreshActivity(worksiteId);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  // A kind this screen has no words for yet is skipped, like one off the contract (docs/26).
  const items = (feed.data?.pages ?? [])
    .flatMap((page) => page.items.map(knownActivity).filter((item): item is IActivityItem => item !== null))
    .flatMap((item) => {
      const values = activityValues(item, locale, t('unnamed'), unitLabel);
      return values === null ? [] : [{ item, values }];
    });
  const since = feed.data?.pages[0]?.trackedSince;

  const onRefresh = async () => {
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await refresh();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>{t('title')}</CardTitle>
          {since && <p className="text-xs text-fg-muted">{t('trackedSince', { date: dayLabel(since, locale) })}</p>}
        </div>
        {feed.isSuccess && (
          <Button size="sm" variant="secondary" loading={refreshing} onClick={() => void onRefresh()}>
            {t('refresh')}
          </Button>
        )}
      </CardHeader>
      <CardBody className="flex flex-col gap-3">
        {refreshFailed && <Alert tone="danger">{t('loadError')}</Alert>}
        {feed.isPending ? (
          <p className="text-sm text-fg-muted">{t('loading')}</p>
        ) : feed.isError ? (
          <div className="flex flex-col items-start gap-2">
            <Alert tone="danger">{t('loadError')}</Alert>
            <Button size="sm" variant="secondary" onClick={() => void feed.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : items.length === 0 && !feed.hasNextPage ? (
          <p className="text-sm text-fg-muted">{t('none')}</p>
        ) : (
          <>
            <ol aria-label={t('title')} className="flex flex-col">
              {groupDeliveries(items).map((entry) => {
                const { item } = entry.kind === 'one' ? entry.row : entry.rows[0]!;
                return (
                  <li key={item.id} className="flex gap-3 border-t border-border py-3 first:border-t-0">
                    <Avatar name={actorName(item.actor, t)} size="sm" decorative />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      {entry.kind === 'one' ? (
                        <p className="text-sm">{t(`kinds.${messageKey(item.kind)}`, entry.row.values)}</p>
                      ) : (
                        <>
                          <p className="text-sm">{t('delivery.title', { order: entry.rows[0]!.values.order ?? '' })}</p>
                          <ul className="list-disc ps-5 text-sm">
                            {entry.rows.map((row) => (
                              <li key={row.item.id}>{t('delivery.line', row.values)}</li>
                            ))}
                          </ul>
                        </>
                      )}
                      <p className="text-xs text-fg-muted">
                        <bdi>{actorName(item.actor, t)}</bdi> · <span className="whitespace-nowrap">{momentLabel(item.occurredAt, locale)}</span>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {feed.hasNextPage ? (
              <div>
                <Button size="sm" variant="ghost" loading={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
                  {t('more')}
                </Button>
              </div>
            ) : (
              <p className="text-xs text-fg-muted">{t('end')}</p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
