import { useLocalSearchParams } from 'expo-router';
import { StatementsScreen } from '@/features/measurements/ui/statements-screen';

export default function MeasurementsRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return <StatementsScreen worksiteId={worksite} />;
}
