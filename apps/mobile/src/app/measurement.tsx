import { useLocalSearchParams } from 'expo-router';
import { StatementScreen } from '@/features/measurements/ui/statement-screen';

export default function MeasurementRoute() {
  const { id, worksite } = useLocalSearchParams<{ id: string; worksite: string }>();
  return <StatementScreen id={id} worksiteId={worksite} />;
}
