import { RequireSession } from '@/features/auth';
import { MyWorksitesPage } from '@/features/my-worksites';

/**
 * « Mes chantiers » — the « Chantiers » tab. It was the home page until the
 * activity feed took `/`; it has its own address again.
 */
export default function Page() {
  return (
    <RequireSession>
      <MyWorksitesPage />
    </RequireSession>
  );
}
