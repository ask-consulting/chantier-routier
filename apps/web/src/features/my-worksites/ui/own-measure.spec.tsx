import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, PlanNodeLevel, PLAN_EDIT_ERRORS, type IMyWorksite, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { ownMeasureAction } from './own-measure';

const held = vi.hoisted(() => ({ permissions: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string) => held.permissions.has(permission),
  useSession: () => ({ user: { id: 'me' } }),
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
import { WorksiteHome } from './worksite-home';

const ID = '11111111-1111-4111-8111-111111111111';
const WORKSITE: IMyWorksite = {
  id: ID,
  code: 'RN1-01',
  name: 'Réfection de la RN1',
  client: null,
  plannedStartDate: '2026-01-01',
  plannedEndDate: '2026-01-31',
  health: 'late',
  progress: 40,
  plannedProgress: 40,
  delayDays: 0,
  phases: [{ label: 'Chaussée', plannedStart: '2026-01-01', plannedEnd: '2026-01-31', progress: 40 }],
  nextSteps: [],
  memberCount: 1,
};
const leaf = (id: string, label: string, more: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.SUBTASK,
  label,
  isControl: false,
  plannedStart: '2026-01-06',
  plannedEnd: '2026-01-10',
  progress: 0,
  children: [],
  ...more,
});
const BOX = leaf('s1', 'Nettoyage', { progressBy: 'done', completionId: null, doneAt: null, doneByLabel: null });
const OWN = (done: number) => leaf('s2', 'Curage des fossés', { progress: 30, progressBy: 'quantities', measure: { planned: 100, done, unit: 'ml', ownMeasure: true } });
const ITEMS = leaf('s3', 'Enrobés', { progress: 30, progressBy: 'quantities', measure: { planned: 100, done: 30, unit: 't', ownMeasure: false } });
const plan = (lines: IWorksiteTask[]) => ({
  tasks: [{ ...leaf('p1', 'Chaussée', { level: PlanNodeLevel.PHASE }), children: [{ ...leaf('t1', 'Couche de base', { level: PlanNodeLevel.TASK }), children: lines }] }],
});
const PLAN_URL = `/worksites/${ID}/plan`;
const sent = (method: 'post' | 'patch', url: string) => (mock.history[method] ?? []).filter((call) => call.url === url).map((call) => JSON.parse(call.data as string));

let mock: MockAdapter;
beforeEach(() => {
  held.permissions = new Set([Permission.PROGRESS_RECORD, Permission.WORKSITE_MANAGE]);
  mock = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  mock.restore();
  cleanup();
});

async function open(lines: IWorksiteTask[]) {
  mock.onGet(PLAN_URL).reply(200, plan(lines));
  renderWithProviders(<WorksiteHome worksite={WORKSITE} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Avancement' }));
  await screen.findAllByText(lines[0]!.label);
}
const dialog = () => screen.getByRole('dialog');

describe('which line gets its own quantity (docs/27)', () => {
  it('is given to a box or a percentage to requalify, not done; changed on one measured by its own; never otherwise', () => {
    expect(ownMeasureAction(BOX)).toBe('give');
    expect(ownMeasureAction(leaf('r', 'R', { progressBy: 'requalify', doneAt: null }))).toBe('give');
    expect(ownMeasureAction({ ...BOX, doneAt: '2026-01-07T10:00:00.000Z' })).toBeNull();
    expect(ownMeasureAction(OWN(0))).toBe('change');
    expect(ownMeasureAction(ITEMS)).toBeNull();
    // Items in several units: no figures, and still measured by the schedule.
    expect(ownMeasureAction(leaf('m', 'M', { progressBy: 'quantities', measure: null }))).toBeNull();
    expect(ownMeasureAction({ ...BOX, isControl: true, progressBy: 'control' })).toBeNull();
    expect(ownMeasureAction({ ...BOX, children: [BOX] })).toBeNull();
  });
});

describe('a task’s own quantity, on the web (docs/27)', () => {
  it('gives a box a unit and what is planned, trimmed and read with a comma, and reads the plan again', async () => {
    mock.onPost('/worksite-tasks/s1/measure').reply(201, {});
    await open([BOX]);
    const reads = mock.history.get.filter((call) => call.url === PLAN_URL).length;
    fireEvent.click(screen.getByRole('button', { name: 'Donner une quantité : Nettoyage' }));
    const save = within(dialog()).getByRole('button', { name: 'Enregistrer' });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog()).getByLabelText('Unité'), { target: { value: ' ml ' } });
    fireEvent.change(within(dialog()).getByLabelText('Quantité prévue'), { target: { value: '0' } });
    expect(within(dialog()).getByText('Un nombre plus grand que 0, trois décimales au plus.')).toBeTruthy();
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog()).getByLabelText('Quantité prévue'), { target: { value: '120,5' } });
    fireEvent.click(save);
    await waitFor(() => expect(sent('post', '/worksite-tasks/s1/measure')).toEqual([{ unit: 'ml', plannedQuantity: 120.5 }]));
    expect(await screen.findByText(`\u2068Nettoyage\u2069 a maintenant sa propre quantité.`)).toBeTruthy();
    await waitFor(() => expect(mock.history.get.filter((call) => call.url === PLAN_URL).length).toBeGreaterThan(reads));
  });

  it('is offered only with the planning’s right on the worksite, and never on a line measured by the schedule', async () => {
    held.permissions = new Set([Permission.PROGRESS_RECORD]);
    await open([BOX, OWN(0)]);
    expect(screen.queryByRole('button', { name: /^Donner une quantité/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Modifier la quantité/ })).toBeNull();
    cleanup();
    held.permissions = new Set([Permission.PROGRESS_RECORD, Permission.WORKSITE_MANAGE]);
    await open([ITEMS]);
    expect(screen.queryByRole('button', { name: /quantité/ })).toBeNull();
  });

  it('changes only what changed, and keeps the unit once a quantity is recorded on it', async () => {
    mock.onPatch('/worksite-tasks/s2/measure').reply(200, {});
    await open([OWN(30)]);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier la quantité : Curage des fossés' }));
    const unit = within(dialog()).getByLabelText('Unité') as HTMLInputElement;
    expect(unit.value).toBe('ml');
    expect(unit.disabled).toBe(true);
    expect(within(dialog()).getByText('L’unité ne change plus : des quantités sont déjà saisies.')).toBeTruthy();
    expect((within(dialog()).getByLabelText('Quantité prévue') as HTMLInputElement).value).toBe('100');
    fireEvent.change(within(dialog()).getByLabelText('Quantité prévue'), { target: { value: '150' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent('patch', '/worksite-tasks/s2/measure')).toEqual([{ plannedQuantity: 150 }]));
  });

  it('sends nothing when nothing changed', async () => {
    await open([OWN(0)]);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier la quantité : Curage des fossés' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mock.history.patch ?? []).toEqual([]);
  });

  it('says a refusal in the reader’s words: a task marked done meanwhile, reopened first', async () => {
    mock.onPost('/worksite-tasks/s1/measure').reply(409, { message: 'x', errors: [{ field: 'plannedQuantity', code: PLAN_EDIT_ERRORS.taskDone, message: 'x' }] });
    await open([BOX]);
    fireEvent.click(screen.getByRole('button', { name: 'Donner une quantité : Nettoyage' }));
    fireEvent.change(within(dialog()).getByLabelText('Unité'), { target: { value: 'u' } });
    fireEvent.change(within(dialog()).getByLabelText('Quantité prévue'), { target: { value: '4' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog()).findByText('Cette tâche est cochée faite : rouvrez-la avant de changer sa quantité ou ses articles.')).toBeTruthy();
  });
});
