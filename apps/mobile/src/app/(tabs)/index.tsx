import { MyDay } from '@/features/my-day/my-day';
import { Screen } from '@/shared/ui/kit';

/** The home: the foreman's day. */
export default function Home() {
  return (
    <Screen>
      <MyDay />
    </Screen>
  );
}
