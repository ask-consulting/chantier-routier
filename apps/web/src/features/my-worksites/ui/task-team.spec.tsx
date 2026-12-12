import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PayMode,
  Permission,
  PlanNodeLevel,
  type IMyWorksite,
  type ITaskTeam,
  type IWorksiteTask,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { TaskTeam } from './task-team';

let granted = new Set<Permission>();
/** Whether what is granted holds on every worksite, or on this one only. */
let everywhere = true;
/** Set: the rights are held on that worksite only — an unscoped check still sees them, one on another worksite does not. */
let onlyOn: string | null = null;
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission, worksiteId?: string) => granted.has(permission) && (onlyOn === null || worksiteId === undefined || worksiteId === onlyOn),
  // What is granted, on every worksite.
  useAccessGrant: () => ({
    accesses: [{ permissions: [...granted], allWorksites: everywhere, worksiteIds: everywhere ? [] : [ID] }],
  }),
}));

const ID = '11111111-1111-4111-8111-111111111111';
const worksite: IMyWorksite = {
  id: ID,
  code: 'C',
  name: 'Chantier',
  client: null,
  plannedStartDate: '2026-01-01',
  plannedEndDate: '2026-01-31',
  health: 'ok',
  progress: 0,
  plannedProgress: 0,
  delayDays: 0,
  phases: [{ label: 'Gros œuvre', plannedStart: null, plannedEnd: null, progress: 0 }],
  nextSteps: [],
  memberCount: 0,
};
const line = (
  id: string,
  label: string,
  level: PlanNodeLevel,
  children: IWorksiteTask[] = [],
): IWorksiteTask => ({
  id,
  level,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children,
});
const plan = {
  tasks: [
    line('p', 'Gros œuvre', PlanNodeLevel.PHASE, [
      line('t', 'Fondations', PlanNodeLevel.TASK, [line('s', 'Coulage', PlanNodeLevel.SUBTASK)]),
    ]),
  ],
};
const team = {
  workers: [
    {
      id: 'a',
      taskId: 't',
      workerId: 'w1',
      workerName: 'Karim',
      qualification: 'Maçon',
      payMode: PayMode.DAY,
      rate: 52000,
    },
  ],
  equipment: [
    {
      id: 'l',
      taskId: 's',
      equipmentAssignmentId: 'b',
      designation: 'Bétonnière',
      startDate: '2026-01-01',
      endDate: '2026-01-05',
    },
  ],
  crew: [] as ITaskTeam['crew'],
};
/** The guard, on the worksite itself. */
const guard = { id: 'ww1', worksiteId: ID, workerId: 'w3', workerName: 'Hédi', qualification: 'Gardien', payMode: PayMode.DAY, rate: 35000 };

let mock: MockAdapter;
beforeEach(() => {
  onlyOn = null;
  everywhere = true;
  granted = new Set([
    Permission.WORKSITE_MANAGE,
    Permission.BUDGET_READ,
    Permission.PAYROLL_READ,
    Permission.EQUIPMENT_READ,
  ]);
  mock = new MockAdapter(apiClient);
  mock.onGet(`/worksites/${ID}/plan`).reply(200, plan);
  mock.onGet(`/worksites/${ID}/task-team`).reply(200, team);
  mock.onGet('/payroll/rates').reply(200, [{ workerId: 'w2', hourlyRate: 6500 }]);
  mock.onGet(/\/workers/).reply(200, {
    items: [{ id: 'w2', name: 'Slim', qualification: null, hourlyRate: 6500 }],
    total: 1,
    page: 1,
    limit: 1,
  });
  mock.onGet(/\/equipment-assignments/).reply(200, {
    items: [
      { id: 'b2', startDate: '2026-12-01', endDate: '2026-12-05', equipment: { designation: 'Niveleuse', fleetNumber: 'N-02' } },
      { id: 'b3', startDate: '2026-12-08', endDate: '2026-12-10', equipment: { designation: 'Niveleuse', fleetNumber: 'N-02' } },
      { id: 'b4', startDate: '2026-12-01', endDate: '2026-12-05', equipment: { designation: 'Niveleuse', fleetNumber: null } },
    ],
    total: 3,
    page: 1,
    limit: 100,
  });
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

describe('TaskTeam', () => {
  it('shows who and what works on each task and subtask, with the pay', async () => {
    renderWithProviders(<TaskTeam worksite={worksite} />);

    expect(await screen.findByText(/Karim · Au jour/)).toBeTruthy();
    expect(screen.getByText(/52,000/)).toBeTruthy();
    expect(screen.getByText('Bétonnière')).toBeTruthy();
    expect(screen.getByText('Coulage')).toBeTruthy();
  });

  it('keeps the actions from one who manages another worksite only', async () => {
    onlyOn = 'another-worksite';
    mock.onGet(`/worksites/${ID}/task-team`).reply(200, team);
    renderWithProviders(<TaskTeam worksite={worksite} />);

    expect(await screen.findByText(/^Karim/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Affecter à/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Retirer/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rattacher un ouvrier' })).toBeNull();
  });

  it('keeps the pay from whoever cannot read budgets, and the actions from who cannot manage', async () => {
    granted = new Set();
    mock.onGet(`/worksites/${ID}/task-team`).reply(200, {
      ...team,
      workers: team.workers.map(({ rate: _rate, ...w }) => w),
    });
    renderWithProviders(<TaskTeam worksite={worksite} />);

    expect(await screen.findByText('Karim · Au jour')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Affecter à/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Retirer/ })).toBeNull();
  });

  it('puts a worker on a task by the day, at their rate unless another is typed', async () => {
    mock.onPost('/worksite-tasks/t/workers').reply(201, {});
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Affecter à Fondations' }));

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Slim' });
    // Nobody chosen yet: the worker's rate is still to come, not missing.
    expect(within(dialog).getByText("Vide : le tarif de l'ouvrier.")).toBeTruthy();
    expect(within(dialog).queryByText(/aucun tarif de l'ouvrier/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });
    expect(
      (within(dialog).getByLabelText(/Tarif journalier/) as HTMLInputElement).placeholder,
    ).toBe('52');
    // Where it will be said: there already, empty.
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({
      workerId: 'w2',
      payMode: 'day',
    });
    // Done: the window closes, and says what was done — the name kept whole in any language.
    await waitFor(() => expect(region.textContent).toBe('\u2068Slim\u2069 est maintenant sur \u2068Fondations\u2069'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers no default rate to whoever does not read the pay — budget:read everywhere is not enough: one is typed', async () => {
    granted.delete(Permission.PAYROLL_READ);
    mock.onPost('/worksite-tasks/t/workers').reply(201, {});
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Affecter à Fondations' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Slim' });
    fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });

    const field = within(dialog).getByLabelText(/Tarif journalier/) as HTMLInputElement;
    expect(field.placeholder).toBe('');
    expect(within(dialog).getByText(/aucun tarif de l'ouvrier/)).toBeTruthy();
    const add = within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    // Read two ways: still closed, until one of them is pressed.
    fireEvent.change(field, { target: { value: '55.000' } });
    expect(add.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: /55\sdinars/ }));
    fireEvent.click(add);

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({ workerId: 'w2', payMode: 'day', rate: 55000 });
    expect(mock.history.get.some((request) => request.url === '/payroll/rates')).toBe(false);
  });

  it('lets one with no rate field try — the API decides, and its « rateToSet » is said', async () => {
    granted.delete(Permission.BUDGET_READ);
    granted.delete(Permission.PAYROLL_READ);
    mock.onPost('/worksite-tasks/t/workers').reply(400, { message: 'x', errors: [{ field: 'rate', code: 'form.errors.rateToSet', message: 'x' }] });
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Affecter à Fondations' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Slim' });
    fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });

    expect(within(dialog).queryByLabelText(/Tarif journalier/)).toBeNull();
    const add = within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    fireEvent.click(add);

    // Not « Indiquez le tarif »: there is no field to type it in.
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Le tarif se fixe par qui lit le budget de ce chantier.');
    expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({ workerId: 'w2', payMode: 'day' });
  });

  it('wants an amount for a lump sum, in millimes once sent', async () => {
    mock.onPost('/worksite-tasks/t/workers').reply(201, {});
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Affecter à Fondations' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Slim' });
    fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });
    fireEvent.change(within(dialog).getByLabelText('Mode de paie'), { target: { value: 'task' } });

    const add = within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" });
    expect(add.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Montant pour la tâche/), {
      target: { value: '900,5' },
    });
    fireEvent.click(add);

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({
      workerId: 'w2',
      payMode: 'task',
      rate: 900500,
    });
  });

  it('says why a worker cannot be added twice', async () => {
    mock.onPost('/worksite-tasks/t/workers').reply(409, {
      message: 'x',
      errors: [{ field: 'workerId', code: 'form.errors.alreadyOnTask', message: 'x' }],
    });
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Affecter à Fondations' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Slim' });
    fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" }));

    expect(await within(dialog).findByText('Déjà affecté à cette tâche.')).toBeTruthy();
    // Refused: the window stays open, nothing said as done.
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('puts a booked machine on a subtask, and takes people and machines off', async () => {
    mock.onPost('/worksite-tasks/s/equipment').reply(204);
    mock.onDelete('/task-workers/a').reply(204);
    mock.onDelete('/task-equipment/l').reply(204);
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Affecter à Coulage' }));
    const dialog = await screen.findByRole('dialog');
    // The same machine twice, and another that reads alike: told apart by the number and the days.
    const named = (await within(dialog).findAllByRole('option', { name: /Niveleuse/ })).map((option) => option.textContent);
    expect(named).toEqual([
      '\u2068Niveleuse · N-02\u2069, du 1 déc. 2026 au 5 déc. 2026',
      '\u2068Niveleuse · N-02\u2069, du 8 déc. 2026 au 10 déc. 2026',
      '\u2068Niveleuse\u2069, du 1 déc. 2026 au 5 déc. 2026',
    ]);
    fireEvent.change(within(dialog).getByLabelText('Engin réservé sur le chantier'), {
      target: { value: 'b2' },
    });
    // The box cuts them off on a phone: under it, whole.
    expect(within(dialog).getByText('Du 1 déc. 2026 au 5 déc. 2026')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: "Ajouter l'engin" }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({
      equipmentAssignmentId: 'b2',
    });
    expect((await screen.findByRole('status')).textContent).toBe('Engin \u2068Niveleuse · N-02\u2069 ajouté à \u2068Coulage\u2069');
    expect(screen.queryByRole('dialog')).toBeNull();

    // A worker: asked first, saying what stays — cancelled, nothing goes.
    fireEvent.click(screen.getByRole('button', { name: 'Retirer Karim de Fondations' }));
    const asked = await screen.findByRole('dialog', { name: 'Retirer Karim ?' });
    expect(within(asked).getByText(/Ses journées déjà pointées restent/)).toBeTruthy();
    // The close cross is « Annuler » too: either keeps everyone.
    fireEvent.click(within(asked).getAllByRole('button', { name: 'Annuler' }).at(-1)!);
    expect(mock.history.delete ?? []).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Retirer Karim de Fondations' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Retirer Karim ?' })).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(mock.history.delete?.map((request) => request.url)).toEqual(['/task-workers/a']));
    // A machine: straight off, nothing of it to lose.
    fireEvent.click(screen.getByRole('button', { name: 'Retirer Bétonnière de Coulage' }));
    await waitFor(() => expect(mock.history.delete).toHaveLength(2));
  });

  it('points to the planning when there is none — and still lets a worker be put on the worksite', async () => {
    mock.onGet(`/worksites/${ID}/plan`).reply(200, { tasks: [] });
    renderWithProviders(<TaskTeam worksite={worksite} />);

    expect(await screen.findByText("Ce chantier n'a pas encore de planning")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rattacher un ouvrier' })).toBeTruthy();
  });

  it('keeps the question open and says so when taking a worker off fails — then goes once it works', async () => {
    mock.onDelete('/task-workers/a').replyOnce(500).onDelete('/task-workers/a').replyOnce(204);
    renderWithProviders(<TaskTeam worksite={worksite} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer Karim de Fondations' }));
    const asked = await screen.findByRole('dialog', { name: 'Retirer Karim ?' });
    fireEvent.click(within(asked).getByRole('button', { name: 'Retirer' }));

    expect(await within(asked).findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Retirer Karim ?' })).toBe(asked);

    fireEvent.click(within(asked).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mock.history.delete).toHaveLength(2);
  });

  describe('on the worksite itself, on no task (#312)', () => {
    it('shows who is there, with the pay, and takes them off', async () => {
      mock.onGet(`/worksites/${ID}/task-team`).reply(200, { ...team, crew: [guard] });
      mock.onDelete('/worksite-workers/ww1').reply(204);
      renderWithProviders(<TaskTeam worksite={worksite} />);

      const crew = await screen.findByRole('region', { name: 'Au chantier, sans tâche' });
      expect(within(crew).getByText(/Hédi · Au jour/)).toBeTruthy();
      expect(within(crew).getByText(/35,000/)).toBeTruthy();
      fireEvent.click(within(crew).getByRole('button', { name: 'Retirer Hédi du chantier' }));
      const asked = await screen.findByRole('dialog', { name: 'Retirer Hédi ?' });
      expect(within(asked).getByText(/ne sera plus sur ce chantier hors tâche/)).toBeTruthy();
      fireEvent.click(within(asked).getByRole('button', { name: 'Retirer' }));
      await waitFor(() => expect(mock.history.delete?.map((request) => request.url)).toEqual(['/worksite-workers/ww1']));
    });

    it('puts a worker on it by the day or the hour only — a lump sum needs a task — at their rate unless another is typed', async () => {
      mock.onPost(`/worksites/${ID}/workers`).reply(201, guard);
      renderWithProviders(<TaskTeam worksite={worksite} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Rattacher un ouvrier' }));

      const dialog = await screen.findByRole('dialog', { name: 'Au chantier, sans tâche' });
      await within(dialog).findByRole('option', { name: 'Slim' });
      const modes = within(within(dialog).getByLabelText('Mode de paie')).getAllByRole('option').map((option) => option.textContent);
      expect(modes).toEqual(['Au jour', "À l'heure"]);
      // No machine on the worksite itself.
      expect(within(dialog).queryByRole('button', { name: "Ajouter l'engin" })).toBeNull();
      fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });
      fireEvent.change(within(dialog).getByLabelText('Mode de paie'), { target: { value: 'hour' } });
      fireEvent.click(within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" }));

      await waitFor(() => expect(mock.history.post).toHaveLength(1));
      expect(mock.history.post[0]?.url).toBe(`/worksites/${ID}/workers`);
      expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({ workerId: 'w2', payMode: 'hour' });
      expect((await screen.findByRole('status')).textContent).toBe('\u2068Slim\u2069 est maintenant sur le chantier');
      expect(screen.queryByRole('dialog', { name: 'Au chantier, sans tâche' })).toBeNull();
    });

    it('says why: already on the worksite, or a rate to type', async () => {
      const refusal = (code: string) => ({ message: 'x', errors: [{ field: 'workerId', code, message: 'x' }] });
      mock.onPost(`/worksites/${ID}/workers`).replyOnce(409, refusal('form.errors.alreadyOnWorksite')).onPost(`/worksites/${ID}/workers`).replyOnce(400, refusal('form.errors.rateToSet'));
      renderWithProviders(<TaskTeam worksite={worksite} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Rattacher un ouvrier' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByRole('option', { name: 'Slim' });
      fireEvent.change(within(dialog).getByLabelText('Ouvrier'), { target: { value: 'w2' } });
      const add = within(dialog).getByRole('button', { name: "Ajouter l'ouvrier" });

      fireEvent.click(add);
      expect(await within(dialog).findByText('Cet ouvrier est déjà sur ce chantier.')).toBeTruthy();
      fireEvent.click(add);
      expect(await within(dialog).findByText(/Indiquez le tarif/)).toBeTruthy();
    });
  });
});
