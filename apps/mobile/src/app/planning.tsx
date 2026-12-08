import { useLocalSearchParams } from 'expo-router';
import { PlanningScreen } from '@/features/planning/ui/planning-screen';

export default function PlanningRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return <PlanningScreen worksiteId={worksite} />;
}
