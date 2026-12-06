'use client';

import { useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { askedDay, siteToday } from '../model/journal-view';
import type { NoteTask } from '../model/note-entry';
import { JournalDay } from './journal-day';
import { JournalDays } from './journal-days';

/**
 * The worksite's journal: its days, and one opened. The day opened is in the
 * address (`?date=`), so a page reloads where it was and can be shared; a day
 * that is not one, or still to come, shows the list.
 */
export function WorksiteJournal({ worksiteId, tasks = [] }: { worksiteId: string; /** The plan's tasks, read where the features meet. */ tasks?: readonly NoteTask[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const today = siteToday();
  const open = askedDay(useSearchParams().get('date'), today);
  const [to, setTo] = useState(today);
  return open === null ? (
    <JournalDays worksiteId={worksiteId} to={to} onSpan={setTo} onOpen={(date) => router.push(`${pathname}?date=${date}`)} />
  ) : (
    <JournalDay worksiteId={worksiteId} date={open} tasks={tasks} onBack={() => router.push(pathname)} />
  );
}
