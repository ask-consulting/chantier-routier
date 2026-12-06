"use client";

import { useLocale, useTranslations } from "next-intl";
import { JOURNAL_WEATHER_LABELS } from "@chantia/shared";
import type { Locale } from "@/shared/i18n/config";
import { Alert, Badge, Button, EmptyState, Skeleton } from "@/shared/ui";
import { useJournalDays } from "../api/journal.queries";
import {
  dayBefore,
  formatDay,
  siteToday,
  spanEnding,
} from "../model/journal-view";

/**
 * The worksite's days, 31 at a time, the latest first — empty ones included,
 * so a day nobody wrote is seen as such. Earlier spans go back as far as one
 * likes: a worksite entered after it started may complete its journal
 * (docs/19). A day opens its page.
 */
export function JournalDays({
  worksiteId,
  to,
  onSpan,
  onOpen,
}: {
  worksiteId: string;
  /** The last day of the span shown. */
  to: string;
  onSpan: (to: string) => void;
  onOpen: (date: string) => void;
}) {
  const t = useTranslations("journal");
  const locale = useLocale() as Locale;
  const span = spanEnding(to);
  const days = useJournalDays(worksiteId, span);
  const today = siteToday();
  const moves = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={() => onOpen(today)}>
        {t("today")}
      </Button>
      <Button
        variant="secondary"
        onClick={() => onSpan(dayBefore(span.from, 1))}
      >
        {t("earlier")}
      </Button>
      {to < today && (
        <Button
          variant="secondary"
          onClick={() =>
            onSpan(dayBefore(to, -31) > today ? today : dayBefore(to, -31))
          }
        >
          {t("later")}
        </Button>
      )}
      <span className="text-sm text-fg-muted">
        {t("span", {
          from: formatDay(span.from, locale),
          to: formatDay(span.to, locale),
        })}
      </span>
    </div>
  );

  if (days.isPending) {
    return (
      <div className="flex flex-col gap-3">
        {moves}
        <Skeleton className="h-24" />
      </div>
    );
  }
  if (days.isError || days.data.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {moves}
        {days.isError ? (
          <Alert tone="danger">{t("loadError")}</Alert>
        ) : (
          <EmptyState
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {moves}
      <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
        {days.data.map((day) => (
          <li key={day.date}>
            <button
              type="button"
              onClick={() => onOpen(day.date)}
              className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-start hover:bg-surface-muted"
            >
              <span className="font-medium">{formatDay(day.date, locale)}</span>
              {day.weather && (
                <span className="text-sm text-fg-muted">
                  {JOURNAL_WEATHER_LABELS[day.weather][locale]}
                </span>
              )}
              {day.badWeatherDay && (
                <Badge tone="signal">{t("badWeatherDay")}</Badge>
              )}
              <span className="ms-auto flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                {day.entryCount === 0
                  ? t("noEntry")
                  : t("entryCount", { count: day.entryCount })}
                {day.incidentCount > 0 && (
                  <Badge tone="danger">
                    {t("incidentCount", { count: day.incidentCount })}
                  </Badge>
                )}
                {day.lateCount > 0 && (
                  <Badge tone="info">
                    {t("lateCount", { count: day.lateCount })}
                  </Badge>
                )}
                {day.closedAt && <Badge tone="success">{t("closed")}</Badge>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
