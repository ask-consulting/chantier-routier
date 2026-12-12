import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';
import { ContractScreen, CostsScreen, EquipmentLogsScreen, HomeScreen, JournalScreen, LinearScreen, MaterialsScreen } from './worksite-screens';

/**
 * A worksite page reached by its address without the right to it says so —
 * the menu hides its entry, but a typed address or a shared link still lands.
 */

let held: Permission[] = [];
/** What each screen told the contract's cache: `false` — forget it all. */
const forgets = vi.hoisted(() => [] as boolean[]);
vi.mock('@/features/auth/model/use-permissions', async (actual) => ({
  ...(await actual<object>()),
  useEveryPermission: (wanted: readonly Permission[]) => wanted.every((permission) => held.includes(permission)),
}));
let outside = false;
vi.mock('@/features/auth/model/use-outside-party', () => ({ useOutsideParty: () => outside }));
vi.mock('@/features/materials', () => ({ TaskMaterials: () => <p>matières des tâches</p>, MaterialPicker: () => null }));
vi.mock('@/features/consumptions', () => ({ CONSUMPTION_READY: true, WorksiteConsumptions: () => <p>matières consommées</p> }));
vi.mock('@/features/equipment-logs', () => ({ EQUIPMENT_LOGS_READY: true, EquipmentLogs: () => <p>le carnet</p> }));
vi.mock('@/features/my-worksites', () => ({
  CurrentWorksite: ({ children }: { children: (worksite: { id: string; name: string }) => React.ReactNode }) =>
    children({ id: 'ws-1', name: 'RN7' }),
  WorksiteHome: () => null,
  WorksiteMembers: () => null,
  currentPhaseIndex: () => 0,
}));
vi.mock('@/features/contract', () => ({
  ContractItems: () => <p>bordereau</p>,
  MarketSheet: () => null,
  MarketDeadline: () => null,
  useContractualEnd: () => null,
  ExpectedLatePenalty: () => null,
  TaskQuantities: () => null,
  LinearView: () => <p>la route</p>,
  useForgetContractWhenDenied: (allowed: boolean) => void forgets.push(allowed),
}));
vi.mock('@/features/organization', () => ({ StorageNotice: () => <p>espace presque plein</p> }));
vi.mock('@/features/costs', () => ({
  WorksiteCostDashboard: () => <p>les coûts</p>,
  TaskBudgets: () => <p>budgets des tâches</p>,
}));
vi.mock('@/features/journal', () => ({
  WorksiteJournal: () => <p>le journal</p>,
  JournalTodayCard: () => <p>journal du jour</p>,
}));
vi.mock('@/features/worksites', () => ({
  WorksiteCosts: () => null,
  WorksitePage: () => null,
}));

afterEach(() => {
  cleanup();
  outside = false;
});

describe('worksite screens reached without the right', () => {
  it.each([
    ['the linear view, without contract:read', LinearScreen, [Permission.WORKSITE_READ]],
    ['the linear view, without worksite:read', LinearScreen, [Permission.CONTRACT_READ]],
    ['the schedule, without contract:read', ContractScreen, [Permission.WORKSITE_READ]],
    ['the costs, without worksite:read', CostsScreen, [Permission.BUDGET_READ, Permission.CONTRACT_READ]],
    ['the materials, without material:read', MaterialsScreen, [Permission.WORKSITE_READ]],
    ['the journal, without journal:read', JournalScreen, [Permission.WORKSITE_READ, Permission.EXPENSE_READ]],
  ] as const)('says access is refused: %s', (_case, Screen, permissions) => {
    held = [...permissions];
    renderWithProviders(<Screen />);
    expect(screen.getByText('Accès refusé')).toBeTruthy();
    expect(screen.queryByText(/bordereau|la route|les coûts|le journal|matières/)).toBeNull();
  });

  it.each([
    ['the linear view', LinearScreen],
    ['the schedule', ContractScreen],
  ] as const)('%s, the screen that stays, forgets the contract when contract:read is held nowhere — keeps it when held', (_case, Screen) => {
    forgets.length = 0;
    held = [Permission.WORKSITE_READ];
    renderWithProviders(<Screen />);
    expect(forgets).toContain(false);
    cleanup();
    forgets.length = 0;
    held = [Permission.WORKSITE_READ, Permission.CONTRACT_READ];
    renderWithProviders(<Screen />);
    expect(forgets.length).toBeGreaterThan(0);
    expect(forgets).not.toContain(false);
  });

  it.each([
    [LinearScreen, [Permission.WORKSITE_READ, Permission.CONTRACT_READ], 'la route'],
    [ContractScreen, [Permission.CONTRACT_READ], 'bordereau'],
    // The figures for whoever reads the worksite: the dashboard itself shows the money only with budget:read.
    [CostsScreen, [Permission.WORKSITE_READ], 'les coûts'],
    [CostsScreen, [Permission.WORKSITE_READ], 'budgets des tâches'],
    [JournalScreen, [Permission.JOURNAL_READ], 'le journal'],
  ] as const)('draws the page with the right', (Screen, permissions, content) => {
    held = [...permissions];
    renderWithProviders(<Screen />);
    expect(screen.getByText(content)).toBeTruthy();
    expect(screen.queryByText('Accès refusé')).toBeNull();
  });

  it.each([
    [MaterialsScreen, /matières/],
    [EquipmentLogsScreen, /le carnet/],
  ] as const)('keeps a page of the company’s own from an outside party, and draws it for the others', (Screen, content) => {
    held = [Permission.WORKSITE_READ, Permission.MATERIAL_READ];
    renderWithProviders(<Screen />);
    expect(screen.getAllByText(content).length).toBeGreaterThan(0);
    cleanup();
    outside = true;
    renderWithProviders(<Screen />);
    expect(screen.getByText('Cette page est réservée aux comptes de l’entreprise.')).toBeTruthy();
    expect(screen.queryByText(content)).toBeNull();
  });

  it('shows today’s journal on the home only to one who reads this worksite’s journal', () => {
    held = [Permission.WORKSITE_READ];
    const view = renderWithProviders(<HomeScreen />);
    expect(screen.queryByText('journal du jour')).toBeNull();
    view.unmount();
    held = [Permission.JOURNAL_READ];
    renderWithProviders(<HomeScreen />);
    expect(screen.getByText('journal du jour')).toBeTruthy();
    expect(screen.getByText('espace presque plein')).toBeTruthy();
  });
});
