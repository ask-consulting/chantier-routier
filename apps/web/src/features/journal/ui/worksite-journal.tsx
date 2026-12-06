'use client';

import { useState } from 'react';
import { JournalDay } from './journal-day';
import { JournalDays } from './journal-days';
import type { NoteTask } from '../model/note-entry';

/** The worksite's journal: its days, and one opened. */
export function WorksiteJournal({ worksiteId, tasks = [] }: { worksiteId: string; /** The plan's tasks, read where the features meet. */ tasks?: readonly NoteTask[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return open === null ? (
    <JournalDays worksiteId={worksiteId} onOpen={setOpen} />
  ) : (
    <JournalDay worksiteId={worksiteId} date={open} tasks={tasks} onBack={() => setOpen(null)} />
  );
}
