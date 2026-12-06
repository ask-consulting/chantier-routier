'use client';

import { useState } from 'react';
import { JournalDay } from './journal-day';
import { JournalDays } from './journal-days';

/** The worksite's journal: its days, and one opened. */
export function WorksiteJournal({ worksiteId }: { worksiteId: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return open === null ? (
    <JournalDays worksiteId={worksiteId} onOpen={setOpen} />
  ) : (
    <JournalDay worksiteId={worksiteId} date={open} onBack={() => setOpen(null)} />
  );
}
