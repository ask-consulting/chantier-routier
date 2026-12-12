import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, UserKind } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';

/**
 * The company's own pages, from the first paint: whose session it is, is not
 * known yet. Nothing of them is drawn — so nothing asked — before it is known,
 * nor after for an outside party whose profile grants the right.
 */
const state = vi.hoisted(() => ({
  session: { user: null as object | null, loading: true, silence: null as string | null },
  drawn: vi.fn(),
  listeners: new Set<() => void>(),
}));
vi.mock('@/features/auth/model/session-provider', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useSession: () =>
      useSyncExternalStore(
        (changed) => {
          state.listeners.add(changed);
          return () => state.listeners.delete(changed);
        },
        () => state.session,
      ),
  };
});
vi.mock('@/features/auth/api/auth.api', () => ({ fetchMyAccess: () => new Promise(() => {}) }));
vi.mock('@/features/auth/model/use-permissions', async (actual) => ({
  ...(await actual<object>()),
  useEveryPermission: (wanted: readonly Permission[]) => wanted.length > 0 && state.session.user !== null,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/', notFound: () => null }));
vi.mock('@/features/materials', () => ({ TaskMaterials: () => state.drawn(), MaterialPicker: () => null }));
vi.mock('@/features/consumptions', () => ({ CONSUMPTION_READY: true, WorksiteConsumptions: () => state.drawn() }));
vi.mock('@/features/equipment-logs', () => ({ EQUIPMENT_LOGS_READY: true, EquipmentLogs: () => state.drawn() }));
vi.mock('@/features/planning', () => ({ useWorksitePlan: () => ({ data: undefined }), WorksitePlanning: () => null }));
vi.mock('@/features/my-worksites', () => ({
  CurrentWorksite: ({ children }: { children: (worksite: { id: string; name: string }) => React.ReactNode }) => children({ id: 'ws-1', name: 'RN7' }),
  WorksiteHome: () => null,
  WorksiteMembers: () => null,
  currentPhaseIndex: () => 0,
}));

import MaterialsPage from './materials/page';
import EquipmentLogsPage from './equipment-logs/page';

const known = (kind: UserKind) =>
  act(() => {
    state.session = { user: { id: 'u-1', kind }, loading: false, silence: null };
    state.listeners.forEach((changed) => changed());
  });

beforeEach(() => {
  state.session = { user: null, loading: true, silence: null };
  state.drawn.mockReset().mockReturnValue(<p>dessiné</p>);
});
afterEach(cleanup);

describe.each([
  ['materials', MaterialsPage],
  ['equipment logs', EquipmentLogsPage],
] as const)('the page of the %s, the session not known yet', (_name, Page) => {
  it('draws nothing while it loads, nor once an outside party is known', () => {
    renderWithProviders(<Page />);
    expect(state.drawn).not.toHaveBeenCalled();
    known(UserKind.EXTERNAL);
    expect(screen.getByText('Cette page est réservée aux comptes de l’entreprise.')).toBeTruthy();
    expect(state.drawn).not.toHaveBeenCalled();
  });

  it('draws the page once one of the company is known', () => {
    renderWithProviders(<Page />);
    known(UserKind.STAFF);
    expect(state.drawn).toHaveBeenCalled();
  });
});
