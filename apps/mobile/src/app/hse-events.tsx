import { Redirect, useLocalSearchParams } from 'expo-router';
import { HSE_READY } from '@/features/hse/hse-ready';
import { EventsScreen } from '@/features/hse/ui/events-screen';
import { isUuid } from '@/shared/lib/uuid';

/** The worksite's safety reports (docs/36 §5) — closed with the report itself. */
export default function HseEventsRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return HSE_READY && isUuid(worksite) ? <EventsScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
