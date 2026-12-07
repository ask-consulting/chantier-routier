import { useLocalSearchParams } from 'expo-router';
import { ConsumptionScreen } from '@/features/consumptions/ui/consumption-screen';

export default function ConsumptionRoute() {
  const { worksite, task, label } = useLocalSearchParams<{ worksite: string; task: string; label: string }>();
  return <ConsumptionScreen worksiteId={worksite} taskId={task} taskLabel={label ?? ''} />;
}
