import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel, TaskLinkKind, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

/** The switch, flipped per test, read through its module as it will be once it is gone. */
const flags = vi.hoisted(() => ({ ready: true }));
vi.mock('../model/links', async (original) => ({
  ...(await original<typeof import('../model/links')>()),
  get PLAN_LINKS_READY() {
    return flags.ready;
  },
}));
vi.mock('@/features/auth', () => ({ usePermission: () => true }));
import { WorksitePlanning } from './worksite-planning';

const line = (id: string, level: PlanNodeLevel, label: string, children: IWorksiteTask[] = []): IWorksiteTask => ({
  id,
  level,
  label,
  isControl: false,
  plannedStart: '2027-01-04',
  plannedEnd: '2027-01-08',
  progress: 0,
  children,
});
// Links supplied by the test, never demonstration data on a screen: the API serves none yet.
const PLAN = {
  tasks: [line('p', PlanNodeLevel.PHASE, 'Chaussée', [line('a', PlanNodeLevel.TASK, 'Terrassement'), line('b', PlanNodeLevel.TASK, 'Compactage')])],
  links: [{ id: 'l1', predecessorId: 'a', successorId: 'b', kind: TaskLinkKind.FINISH_START, lagDays: 0 }],
};

let mock: MockAdapter;
beforeEach(() => {
  flags.ready = true;
  mock = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 1200, width: 1200, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
  mock.onGet('/worksites/ws-1/plan').reply(200, PLAN);
  mock.onGet('/plan-templates').reply(200, []);
  mock.onGet('/organization-plans').reply(200, []);
});
afterEach(() => {
  vi.restoreAllMocks();
  mock.restore();
  cleanup();
});

describe('the planning’s links on the worksite (behind PLAN_LINKS_READY)', () => {
  it('open: the chart shows the links it is given, and « Après… » opens on a lowest line in edit mode', async () => {
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    expect(await screen.findByRole('button', { name: 'Ce qui décide de la fin' })).toBeTruthy();
    expect(screen.getByTestId('link-arrows').querySelector('[data-link="l1"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier le planning' }));
    // A phase waits for nothing by itself: no « Après… » on it.
    expect(screen.queryByRole('button', { name: 'Ce qui vient avant « \u2068Chaussée\u2069 »' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ce qui vient avant « \u2068Compactage\u2069 »' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Retirer le lien avec « \u2068Terrassement\u2069 »' })).toBeTruthy();
  });

  it('closed: the chart and the editor of before — no filter, no arrow, no « Après… »', async () => {
    flags.ready = false;
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    expect(screen.queryByRole('button', { name: /^Ce qui vient avant/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Terminé' }));
    await screen.findByRole('button', { name: 'Modifier le planning' });
    expect(screen.queryByRole('button', { name: 'Ce qui décide de la fin' })).toBeNull();
    expect(screen.queryByTestId('link-arrows')).toBeNull();
  });
});
