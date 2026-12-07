import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

/** The flag, flipped per test: the screen reads it through the module, as it will once it is gone. */
const flags = vi.hoisted(() => ({ ready: true }));
vi.mock('../model/plan-edit', async (original) => ({
  ...(await original<typeof import('../model/plan-edit')>()),
  get PLAN_EDIT_READY() {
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
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children,
});
const decapage = line('sub-1', PlanNodeLevel.SUBTASK, 'Décapage');
const deblai = line('task-1', PlanNodeLevel.TASK, 'Déblai', [decapage]);
const terrassement = line('phase-1', PlanNodeLevel.PHASE, 'Terrassement', [deblai]);
const PLAN_URL = '/worksites/ws-1/plan';
const ADD_URL = '/worksites/ws-1/plan/tasks';
const refusal = (status: number, field: string, code: string) => [status, { message: 'x', errors: [{ field, code, message: 'x' }] }] as const;

let mock: MockAdapter;
beforeEach(() => {
  flags.ready = true;
  mock = new MockAdapter(apiClient);
  // jsdom has no modal dialog.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  mock.onGet('/plan-templates').reply(200, []);
  mock.onGet('/organization-plans').reply(200, []);
});
afterEach(() => {
  mock.restore();
  cleanup();
});
const posted = () => mock.history.post.filter((request) => request.url === ADD_URL).map((request) => JSON.parse(request.data as string));

describe('editing the planning (docs/22)', () => {
  it('offers neither « Modifier » nor « Partir de zéro » before the API serves them', async () => {
    flags.ready = false;
    mock.onGet(PLAN_URL).reply(200, { tasks: [] });
    const view = renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    expect(await screen.findByRole('button', { name: 'Créer le planning' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Partir de zéro' })).toBeNull();
    view.unmount();

    mock.resetHandlers();
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    // No line dated: the chart says so.
    await screen.findByText("Aucune ligne n'est datée pour l'instant.");
    expect(screen.queryByRole('button', { name: 'Modifier le planning' })).toBeNull();
  });

  it('starts from nothing: the click sends nothing, the first phase added starts the planning — the field stays open for the next', async () => {
    mock.onGet(PLAN_URL).replyOnce(200, { tasks: [] }).onGet(PLAN_URL).reply(200, { tasks: [line('p-new', PlanNodeLevel.PHASE, 'Chaussée')] });
    mock.onPost(ADD_URL).reply(201, line('p-new', PlanNodeLevel.PHASE, 'Chaussée'));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Partir de zéro' }));
    expect(mock.history.post).toHaveLength(0);

    const field = screen.getByLabelText('Nouvelle phase') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: '  Chaussée ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));

    await waitFor(() => expect(posted()).toEqual([{ label: 'Chaussée' }]));
    expect(await screen.findByText('Chaussée')).toBeTruthy();
    expect((screen.getByLabelText('Nouvelle phase') as HTMLInputElement).value).toBe('');
  });

  it('adds a task under a phase and a subtask under a task, never anything under a subtask', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onPost(ADD_URL).reply(201, line('x', PlanNodeLevel.TASK, 'x'));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));

    // A subtask's row: renamed and dated, nothing added under it.
    const subtaskRow = screen.getByText('Décapage').parentElement!;
    expect(within(subtaskRow).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Renommer Décapage', 'Modifier les dates de Décapage', 'Supprimer Décapage']);

    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une tâche sous Terrassement' }));
    fireEvent.change(screen.getByLabelText(/Nouvelle tâche sous/), { target: { value: 'Remblai' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ajouter' })[0]!);
    await waitFor(() => expect(posted()).toEqual([{ label: 'Remblai', parentId: 'phase-1' }]));

    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une sous-tâche sous Déblai' }));
    fireEvent.change(screen.getByLabelText(/Nouvelle sous-tâche sous/), { target: { value: 'Purge' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ajouter' })[0]!);
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual({ label: 'Purge', parentId: 'task-1' });
  });

  it('says a line already used takes nothing under it, and to add one beside it', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onPost(ADD_URL).reply(...refusal(409, 'parentId', 'form.errors.taskInUse'));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une sous-tâche sous Déblai' }));
    const field = screen.getByLabelText(/Nouvelle sous-tâche sous/);
    fireEvent.change(field, { target: { value: 'Purge' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ajouter' })[0]!);

    expect(await screen.findByText(/est déjà utilisée .* Ajoutez plutôt une ligne à côté/)).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });

  it('renames in place: Enter sends the label, Escape and an empty name send nothing', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onPatch('/worksite-tasks/task-1').reply(204);
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));

    fireEvent.click(screen.getByRole('button', { name: 'Renommer Déblai' }));
    let field = screen.getByLabelText(/Nouveau nom de/) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'Autre' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByLabelText(/Nouveau nom de/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Renommer Déblai' }));
    field = screen.getByLabelText(/Nouveau nom de/) as HTMLInputElement;
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.submit(field.closest('form')!);
    expect(mock.history.patch).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Renommer Déblai' }));
    field = screen.getByLabelText(/Nouveau nom de/) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'Déblai en masse' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0]!.data as string)).toEqual({ label: 'Déblai en masse' });
    await waitFor(() => expect(screen.queryByLabelText(/Nouveau nom de/)).toBeNull());
  });

  it('says a completed worksite takes no change, and a planning changed meanwhile is read again', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onPatch('/worksite-tasks/task-1').reply(...refusal(409, 'worksiteId', 'form.errors.worksiteCompleted'));
    mock.onPost(ADD_URL).reply(404, { message: 'x' });
    const completedSeen = vi.fn();
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" onCompleted={completedSeen} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));

    fireEvent.click(screen.getByRole('button', { name: 'Renommer Déblai' }));
    const field = screen.getByLabelText(/Nouveau nom de/);
    fireEvent.change(field, { target: { value: 'X' } });
    fireEvent.submit(field.closest('form')!);
    expect(await screen.findByText('Ce chantier est terminé : son planning ne se modifie plus.')).toBeTruthy();
    // Completed meanwhile: the edit mode ends, and whoever passed `completed` is told.
    expect(screen.queryByRole('region', { name: 'Modifier le planning' })).toBeNull();
    expect(completedSeen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier le planning' }));

    const reads = mock.history.get.filter((request) => request.url === PLAN_URL).length;
    const phase = screen.getByLabelText('Nouvelle phase');
    fireEvent.change(phase, { target: { value: 'Y' } });
    fireEvent.submit(phase.closest('form')!);
    expect(await screen.findByText('Le planning a changé entre-temps : il a été relu.')).toBeTruthy();
    await waitFor(() => expect(mock.history.get.filter((request) => request.url === PLAN_URL).length).toBeGreaterThan(reads));
  });

  it('dates a lowest line from the editor — a planning started from nothing has no chart to reach it from', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onPatch('/worksite-tasks/sub-1').reply(204);
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    // Only the lowest line: a parent takes its children's dates.
    expect(screen.queryByRole('button', { name: 'Modifier les dates de Déblai' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier les dates de Décapage' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText(/Début/) as HTMLInputElement).value).toBe('');
  });

  it('deletes a line once confirmed, the confirmation counting the lines it takes and saying what goes with them', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onDelete('/worksite-tasks/phase-1').reply(204);
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer Terrassement' }));

    const asked = await screen.findByRole('dialog');
    // The phase, its task and its subtask: 2 under it, 3 in all.
    expect(within(asked).getByText(/sera supprimée avec les 2 lignes en dessous : 3 lignes en tout/)).toBeTruthy();
    expect(within(asked).getByText(/affectations d'ouvriers et d'engins, les matières, le budget/)).toBeTruthy();
    expect(mock.history.delete).toHaveLength(0);
    fireEvent.click(within(asked).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(mock.history.delete).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says a line alone as such, and keeps the question open when the line holds records', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onDelete('/worksite-tasks/sub-1').reply(...refusal(409, 'id', 'form.errors.taskHasRecords'));
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer Décapage' }));

    const asked = await screen.findByRole('dialog');
    expect(within(asked).getByText(/^.Décapage. sera supprimée\.$/)).toBeTruthy();
    fireEvent.click(within(asked).getByRole('button', { name: 'Supprimer' }));
    expect(await within(asked).findByText(/Des saisies portent sur cette ligne .* Vous pouvez la renommer/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBe(asked);
  });

  it('closes the question on a line already deleted meanwhile, once the planning is read again', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onDelete('/worksite-tasks/sub-1').reply(404, { message: 'x' });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    const reads = mock.history.get.filter((request) => request.url === PLAN_URL).length;
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer Décapage' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(mock.history.get.filter((request) => request.url === PLAN_URL).length).toBeGreaterThan(reads));
  });

  it('reads the planning again after a rename refused as unknown — a line deleted meanwhile', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    mock.onPatch('/worksite-tasks/task-1').reply(404, { message: 'x' });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    const reads = mock.history.get.filter((request) => request.url === PLAN_URL).length;
    fireEvent.click(screen.getByRole('button', { name: 'Renommer Déblai' }));
    const field = screen.getByLabelText(/Nouveau nom de/);
    fireEvent.change(field, { target: { value: 'X' } });
    fireEvent.submit(field.closest('form')!);
    expect(await screen.findByText('Le planning a changé entre-temps : il a été relu.')).toBeTruthy();
    await waitFor(() => expect(mock.history.get.filter((request) => request.url === PLAN_URL).length).toBeGreaterThan(reads));
  });

  it('offers no edit on a completed worksite', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [] });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" completed />);
    expect(await screen.findByRole('button', { name: 'Créer le planning' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Partir de zéro' })).toBeNull();
  });

  it('leaves the edit mode on « Terminé », back to the chart', async () => {
    mock.onGet(PLAN_URL).reply(200, { tasks: [terrassement] });
    renderWithProviders(<WorksitePlanning worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le planning' }));
    const editor = screen.getByRole('region', { name: 'Modifier le planning' });
    expect(within(editor).getByText('Terrassement')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Terminé' }));
    expect(screen.queryByRole('region', { name: 'Modifier le planning' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Modifier le planning' })).toBeTruthy();
  });
});
