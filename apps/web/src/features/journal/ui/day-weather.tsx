'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { JOURNAL_REASON_MAX, JOURNAL_WEATHER_LABELS, JournalWeather, saysSomething, type IJournalDay } from '@chantia/shared';
import { Alert, Button, Card, CardBody, ConfirmDialog } from '@/shared/ui';
import type { Locale } from '@/shared/i18n/config';
import { closeJournalDay, putJournalWeather } from '../api/journal.api';
import { journalKeys } from '../api/journal.queries';
import { dayError } from '../model/note-entry';

/**
 * The day's weather, set by one who writes — against the version read with
 * the page: if someone changed it meanwhile, nothing is overwritten, the page
 * is read again. Then the closing, by one who closes days: once, and from then
 * on nothing changes but late notes.
 */
export function DayWeather({ worksiteId, day, writes, closes }: { worksiteId: string; day: IJournalDay; writes: boolean; closes: boolean }) {
  const t = useTranslations('journalDay');
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const [weather, setWeather] = useState<JournalWeather | ''>(day.weather ?? '');
  const [badWeatherDay, setBadWeatherDay] = useState(day.badWeatherDay);
  const [reason, setReason] = useState(day.badWeatherReason ?? '');
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const closed = day.closedAt !== null;

  // What the server says next is the page: kept as it is, then the list read again.
  const settle = async (next: IJournalDay) => {
    queryClient.setQueryData(journalKeys.day(worksiteId, day.date), next);
    await queryClient.invalidateQueries({ queryKey: journalKeys.days(worksiteId) });
  };
  // Refused: the page changed under us — read again, so the next try starts from it.
  const refused = async (error: unknown) => {
    setFailure(dayError(error));
    await queryClient.invalidateQueries({ queryKey: journalKeys.ofWorksite(worksiteId) });
  };

  const save = useMutation({
    mutationFn: () =>
      putJournalWeather(worksiteId, day.date, {
        weather: weather || null,
        badWeatherDay,
        badWeatherReason: badWeatherDay ? reason.trim() : null,
        version: day.version,
      }),
    onMutate: () => setFailure(null),
    onSuccess: settle,
    onError: refused,
  });
  const close = useMutation({
    mutationFn: () => closeJournalDay(worksiteId, day.date),
    onMutate: () => setFailure(null),
    onSuccess: async (next) => {
      setConfirming(false);
      await settle(next);
    },
    onError: async (error) => {
      setConfirming(false);
      await refused(error);
    },
  });

  if (closed || (!writes && !closes)) {
    return null;
  }
  const reasonMissing = badWeatherDay && !saysSomething(reason);
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        {failure && <Alert tone="danger">{t(`errors.${failure}`)}</Alert>}
        {writes && (
          <form
            method="post"
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!reasonMissing) {
                save.mutate();
              }
            }}
          >
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('weather')}
              <select
                value={weather}
                onChange={(event) => setWeather(event.target.value as JournalWeather | '')}
                className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
              >
                <option value="">{t('noWeather')}</option>
                {Object.values(JournalWeather).map((value) => (
                  <option key={value} value={value}>
                    {JOURNAL_WEATHER_LABELS[value][locale]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={badWeatherDay} onChange={(event) => setBadWeatherDay(event.target.checked)} />
              {t('badWeatherDay')}
            </label>
            {badWeatherDay && (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t('reason')}
                <textarea
                  value={reason}
                  rows={2}
                  maxLength={JOURNAL_REASON_MAX}
                  required
                  onChange={(event) => setReason(event.target.value)}
                  className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
                />
              </label>
            )}
            <div>
              <Button type="submit" variant="primary" loading={save.isPending} disabled={reasonMissing}>
                {t('saveWeather')}
              </Button>
            </div>
          </form>
        )}
        {closes && (
          <div>
            <Button variant="secondary" onClick={() => setConfirming(true)}>
              {t('close')}
            </Button>
          </div>
        )}
        <ConfirmDialog
          open={confirming}
          title={t('closeTitle')}
          description={t('closeDescription')}
          confirmLabel={t('confirmClose')}
          cancelLabel={t('keepOpen')}
          pending={close.isPending}
          onConfirm={() => close.mutate()}
          onCancel={() => setConfirming(false)}
        />
      </CardBody>
    </Card>
  );
}
