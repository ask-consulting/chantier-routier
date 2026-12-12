import { Redirect, useLocalSearchParams } from 'expo-router';
import { HSE_READY } from '@/features/hse/hse-ready';
import { TalksScreen } from '@/features/hse/ui/talks-screen';
import { isUuid } from '@/shared/lib/uuid';

/** The worksite's safety talks (docs/36 §3) — closed with the safety report. */
export default function HseTalksRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return HSE_READY && isUuid(worksite) ? <TalksScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
