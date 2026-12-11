import { Redirect, useLocalSearchParams } from 'expo-router';
import { HSE_READY } from '@/features/hse/hse-ready';
import { TalkFromPlus, TalkScreen } from '@/features/hse/ui/talk-screen';

/** The day's safety talk (docs/36 §3) — from « Ma journée » on its worksite, from the « + » on one chosen. Closed with the safety report. */
export default function SafetyTalkRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  if (!HSE_READY) {
    return <Redirect href="/" />;
  }
  return worksite ? <TalkScreen worksiteId={worksite} /> : <TalkFromPlus />;
}
