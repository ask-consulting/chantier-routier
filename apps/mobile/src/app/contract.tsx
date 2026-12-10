import { useLocalSearchParams } from 'expo-router';
import { ContractScreen } from '@/features/contract/ui/contract-screen';

export default function ContractRoute() {
  const { worksite } = useLocalSearchParams<{ worksite: string }>();
  return <ContractScreen worksiteId={worksite} />;
}
