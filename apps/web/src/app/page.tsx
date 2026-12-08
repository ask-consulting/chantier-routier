import { RequireSession } from '@/features/auth';
import { HomeScreen } from './worksite-screens';

/**
 * The home page: the current worksite, read like a profile. Which worksite is
 * the switcher's choice, remembered in a cookie — see `features/my-worksites`.
 */
export default function Home() {
  return (
    <RequireSession>
      <HomeScreen />
    </RequireSession>
  );
}
