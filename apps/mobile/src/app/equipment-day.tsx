import { useLocalSearchParams } from 'expo-router';
import { EquipmentDayScreen } from '@/features/equipment-day/ui/equipment-day-screen';

export default function EquipmentDayRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return <EquipmentDayScreen worksiteId={worksite} />;
}
