import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PlanNodeLevel, TaskLinkKind, type ITaskLink, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { LinkDialog } from './link-dialog';

const line = (id: string, label: string, children: IWorksiteTask[] = []): IWorksiteTask => ({
  id,
  level: children.length ? PlanNodeLevel.PHASE : PlanNodeLevel.TASK,
  label,
  isControl: false,
  plannedStart: '2027-01-04',
  plannedEnd: '2027-01-08',
  progress: 0,
  children,
});
const TASKS = [line('p', 'Chaussée', [line('a', 'Terrassement'), line('b', 'Compactage'), line('c', 'Enrobés'), line('d', 'Bordures')])];
const LINKS: ITaskLink[] = [{ id: 'l1', predecessorId: 'a', successorId: 'c', kind: TaskLinkKind.FINISH_START, lagDays: 2 }];
const LINKS_URL = '/worksites/ws-1/plan/links';

let mock: MockAdapter;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1/plan').reply(200, { tasks: TASKS, links: LINKS });
});
afterEach(() => {
  mock.restore();
  cleanup();
});

const open = (taskId = 'c') => renderWithProviders(<LinkDialog worksiteId="ws-1" task={TASKS[0]!.children.find((each) => each.id === taskId)!} tasks={TASKS} links={LINKS} onClose={() => undefined} />);
const choices = () => within(screen.getByLabelText('Après la ligne')).getAllByRole('option').map((option) => option.textContent);
const add = () => screen.getByRole('button', { name: 'Lier' });

describe('« Après… »: what a lowest line waits for (docs/33 §3.6)', () => {
  it('lists what it waits for, and offers the other lowest lines only — never itself, a phase, or one already linked', () => {
    open();
    expect(screen.getByRole('button', { name: 'Retirer le lien avec « \u2068Terrassement\u2069 »' })).toBeTruthy();
    expect(screen.getByText('décalage 2 j')).toBeTruthy();
    expect(choices()).toEqual(['Choisir une ligne', 'Compactage', 'Bordures']);
  });

  it('links with its lag, by a list and a field — no drag and drop', async () => {
    mock.onPost(LINKS_URL).reply(201, { id: 'l2' });
    open();
    expect((add() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Après la ligne'), { target: { value: 'b' } });
    fireEvent.change(screen.getByLabelText('Décalage (jours)'), { target: { value: '-3' } });
    fireEvent.click(add());
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]!.data as string)).toEqual({ predecessorId: 'b', successorId: 'c', lagDays: -3 });
  });

  it('refuses a lag out of its bounds, or not whole, before sending anything', () => {
    open();
    fireEvent.change(screen.getByLabelText('Après la ligne'), { target: { value: 'b' } });
    for (const lag of ['366', '-61', '1.5', '']) {
      fireEvent.change(screen.getByLabelText('Décalage (jours)'), { target: { value: lag } });
      expect((add() as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.change(screen.getByLabelText('Décalage (jours)'), { target: { value: '365' } });
    expect((add() as HTMLButtonElement).disabled).toBe(false);
    expect(mock.history.post).toHaveLength(0);
  });

  it('says the loop it would close, by its labels, cut with « … » beyond what the API names', async () => {
    mock.onPost(LINKS_URL).reply(409, {
      message: 'x',
      errors: [{ field: 'predecessorId', code: 'form.errors.linkCycle', message: 'x', params: { path: ['Enrobés', 'Bordures', 'Enrobés'], truncated: true } }],
    });
    open();
    fireEvent.change(screen.getByLabelText('Après la ligne'), { target: { value: 'd' } });
    fireEvent.click(add());
    expect(await screen.findByText('Ce lien fermerait une boucle : « \u2068Enrobés\u2069 » → « \u2068Bordures\u2069 » → « \u2068Enrobés\u2069 » → ….')).toBeTruthy();
  });

  it('says a worksite completed meanwhile', async () => {
    mock.onPost(LINKS_URL).reply(409, { message: 'x', errors: [{ field: 'worksiteId', code: 'form.errors.worksiteCompleted', message: 'x' }] });
    open();
    fireEvent.change(screen.getByLabelText('Après la ligne'), { target: { value: 'b' } });
    fireEvent.click(add());
    expect(await screen.findByText('Le chantier est terminé : son planning ne change plus.')).toBeTruthy();
  });

  it('takes a link off', async () => {
    mock.onDelete('/task-links/l1').reply(204);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer le lien avec « \u2068Terrassement\u2069 »' }));
    await waitFor(() => expect(mock.history.delete).toHaveLength(1));
  });

  it('a line waiting for nothing says so', () => {
    open('a');
    expect(screen.getByText('Cette ligne n’attend aucune autre.'.replace('’', "'"))).toBeTruthy();
  });
});
