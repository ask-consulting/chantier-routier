import { useLocalSearchParams } from 'expo-router';
import { WorksiteScreen } from '@/features/worksites/ui/worksite-screen';

export default function Worksite() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <WorksiteScreen id={id} />;
}
