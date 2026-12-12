import { Redirect, useLocalSearchParams } from 'expo-router';
import { dayOrToday } from '@/features/journal/model/day';
import { DAY_REPORT_READY } from '@/features/journal/report-ready';
import { DayReportScreen } from '@/features/journal/ui/day-report-screen';

export default function DayReportRoute() {
  const { worksiteId, date } = useLocalSearchParams<{ worksiteId: string; date?: string }>();
  // Closed, its address leads nowhere either.
  return DAY_REPORT_READY ? <DayReportScreen worksiteId={worksiteId} date={dayOrToday(date)} /> : <Redirect href="/" />;
}
