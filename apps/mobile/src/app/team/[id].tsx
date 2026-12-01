import { useLocalSearchParams } from 'expo-router';
import { MemberScreen } from '@/features/team/ui/member-screen';

export default function Member() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MemberScreen id={id} />;
}
