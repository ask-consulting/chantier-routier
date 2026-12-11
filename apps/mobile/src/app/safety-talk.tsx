import { Redirect, useLocalSearchParams } from 'expo-router';
import { HSE_READY } from '@/features/hse/hse-ready';
import { TalkScreen } from '@/features/hse/ui/talk-screen';

/** The day's safety talk (docs/36 §3) — closed with the safety report. */
export default function SafetyTalkRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return HSE_READY && worksite ? <TalkScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
