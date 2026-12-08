import { useLocalSearchParams } from 'expo-router';
import { QuantityScreen } from '@/features/quantities/ui/quantity-screen';

export default function QuantitiesRoute() {
  const { worksite, task, label } = useLocalSearchParams<{ worksite: string; task: string; label: string }>();
  return <QuantityScreen worksiteId={worksite} taskId={task} taskLabel={label ?? ''} />;
}
