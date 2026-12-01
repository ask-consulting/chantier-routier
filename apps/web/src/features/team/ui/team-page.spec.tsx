import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { DEMO_TEAM, markAll, togglePresence } from '../model/team';
import { TeamPage } from './team-page';

afterEach(cleanup);

describe('togglePresence', () => {
  it('flips one person and leaves the others, without touching the input', () => {
    const before = new Set(['w1', 'w2']);
    const after = togglePresence(before, 'w2');
    expect([...after]).toEqual(['w1']);
    expect([...togglePresence(after, 'w3')]).toEqual(['w1', 'w3']);
    expect([...before]).toEqual(['w1', 'w2']);
  });
});

describe('markAll', () => {
  it('marks everyone, or no one', () => {
    expect(markAll(DEMO_TEAM, true).size).toBe(DEMO_TEAM.length);
    expect(markAll(DEMO_TEAM, false).size).toBe(0);
  });
});

describe('TeamPage', () => {
  function count() {
    return screen.getByText(/^\d+ \/ \d+$/).textContent;
  }

  it('starts from the usual morning crew, and says it is an example', () => {
    renderWithProviders(<TeamPage />);
    expect(count()).toBe(`4 / ${DEMO_TEAM.length}`);
    expect(screen.getByText(/Exemple : l'équipe est fictive/)).toBeTruthy();
  });

  it('clocks a person in or out with one tap, and the count follows', () => {
    renderWithProviders(<TeamPage />);
    const hedi = screen.getByRole('button', { name: /Hedi Jaziri/ });
    expect(hedi.getAttribute('aria-pressed')).toBe('false');
    expect(hedi.textContent).toContain('Absent');

    fireEvent.click(hedi);
    expect(hedi.getAttribute('aria-pressed')).toBe('true');
    expect(hedi.textContent).toContain('Présent');
    expect(count()).toBe(`5 / ${DEMO_TEAM.length}`);
  });

  it('has a shortcut for everyone and one for no one', () => {
    renderWithProviders(<TeamPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Tous présents' }));
    expect(count()).toBe(`${DEMO_TEAM.length} / ${DEMO_TEAM.length}`);
    fireEvent.click(screen.getByRole('button', { name: 'Personne' }));
    expect(count()).toBe(`0 / ${DEMO_TEAM.length}`);
  });

  it('confirms the validation, and asks again once the roll call changes', () => {
    renderWithProviders(<TeamPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Valider le pointage' }));
    expect(screen.getByRole('status').textContent).toContain('Pointage validé : 4 présents.');

    fireEvent.click(screen.getByRole('button', { name: /Walid Mejri/ }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Valider le pointage' })).toBeTruthy();
  });
});
