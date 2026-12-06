import { router, useLocalSearchParams } from 'expo-router';
import { dayOrToday } from '@/features/journal/model/day';
import { JournalDay } from '@/features/journal/ui/journal-day';

export default function JournalDayRoute() {
  const { worksiteId, date } = useLocalSearchParams<{ worksiteId: string; date?: string }>();
  return <JournalDay worksiteId={worksiteId} date={dayOrToday(date)} onDay={(day) => router.setParams({ date: day })} />;
}
