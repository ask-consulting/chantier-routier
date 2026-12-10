import { useLocalSearchParams } from 'expo-router';
import { StatementScreen } from '@/features/measurements/ui/statement-screen';

export default function MeasurementRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <StatementScreen id={id} />;
}
