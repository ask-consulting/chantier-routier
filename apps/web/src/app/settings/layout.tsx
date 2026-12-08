import type { ReactNode } from 'react';
import { RequireSession } from '@/features/auth';
import { SettingsShell } from './settings-shell';

/** « Paramètres »: everything that is not about the current worksite. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <RequireSession>
      <SettingsShell>{children}</SettingsShell>
    </RequireSession>
  );
}
