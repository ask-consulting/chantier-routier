import { RequireSession } from '@/features/auth';
import { MenuScreen } from './menu-screen';

/** Everything the four tabs do not hold. */
export default function Menu() {
  return (
    <RequireSession>
      <MenuScreen />
    </RequireSession>
  );
}
