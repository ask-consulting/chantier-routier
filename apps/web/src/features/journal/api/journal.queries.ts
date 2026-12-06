'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchJournalDay, fetchJournalDays } from './journal.api';

export const journalKeys = {
  all: ['journal'] as const,
  ofWorksite: (worksiteId: string) => [...journalKeys.all, 'worksite', worksiteId] as const,
  days: (worksiteId: string) => [...journalKeys.ofWorksite(worksiteId), 'days'] as const,
  span: (worksiteId: string, from: string, to: string) => [...journalKeys.days(worksiteId), from, to] as const,
  day: (worksiteId: string, date: string) => [...journalKeys.ofWorksite(worksiteId), 'day', date] as const,
};

export function useJournalDays(worksiteId: string, span: { from: string; to: string }) {
  return useQuery({ queryKey: journalKeys.span(worksiteId, span.from, span.to), queryFn: () => fetchJournalDays(worksiteId, span) });
}

export function useJournalDay(worksiteId: string, date: string) {
  return useQuery({ queryKey: journalKeys.day(worksiteId, date), queryFn: () => fetchJournalDay(worksiteId, date) });
}
