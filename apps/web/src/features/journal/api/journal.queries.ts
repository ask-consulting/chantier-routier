'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchJournalDay, fetchJournalDays } from './journal.api';

export const journalKeys = {
  all: ['journal'] as const,
  ofWorksite: (worksiteId: string) => [...journalKeys.all, 'worksite', worksiteId] as const,
  days: (worksiteId: string) => [...journalKeys.ofWorksite(worksiteId), 'days'] as const,
  day: (worksiteId: string, date: string) => [...journalKeys.ofWorksite(worksiteId), 'day', date] as const,
};

export function useJournalDays(worksiteId: string) {
  return useQuery({ queryKey: journalKeys.days(worksiteId), queryFn: () => fetchJournalDays(worksiteId) });
}

export function useJournalDay(worksiteId: string, date: string) {
  return useQuery({ queryKey: journalKeys.day(worksiteId, date), queryFn: () => fetchJournalDay(worksiteId, date) });
}
