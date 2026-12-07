import { useLocalSearchParams } from 'expo-router';
import { ProgressScreen } from '@/features/worksites/ui/progress-screen';

export default function ProgressRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return <ProgressScreen worksiteId={worksite} />;
}
