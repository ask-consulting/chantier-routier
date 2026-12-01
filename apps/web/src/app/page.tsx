import { RequireSession } from '@/features/auth';
import { HomeScreen } from './home-screen';

/**
 * The home page: the activity feed of every worksite. « Mes chantiers », which
 * used to be here, has its own tab now — `/my-worksites`.
 */
export default function Home() {
  return (
    <RequireSession>
      <HomeScreen />
    </RequireSession>
  );
}
