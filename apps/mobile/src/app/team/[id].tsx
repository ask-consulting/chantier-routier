import { useLocalSearchParams } from 'expo-router';
import { MemberScreen } from '@/features/team/ui/member-screen';

/** `/team/<worker>?worksite=<worksite>`: a worker's month is read on one worksite. */
export default function Member() {
  const { id, worksite } = useLocalSearchParams<{ id: string; worksite: string }>();
  return <MemberScreen workerId={id} worksiteId={worksite} />;
}
