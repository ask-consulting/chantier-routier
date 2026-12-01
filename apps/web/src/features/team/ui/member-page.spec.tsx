import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { amountDue, daysWorked, detailsOf, monthGrid } from '../model/team';
import { MemberPage } from './member-page';
import { TeamPage } from './team-page';

afterEach(cleanup);

describe('monthGrid', () => {
  // November 2026 starts on a Sunday and has 30 days, five of them Sundays.
  const november = monthGrid(2026, 10, [12, 20]);

  it('starts on Monday: six blanks before Sunday the 1st', () => {
    expect(november.slice(0, 6).every((cell) => cell.day === null)).toBe(true);
    expect(november[6]).toEqual({ day: 1, state: 'rest' });
  });

  it('marks Sundays as rest, absences as absent, the rest as present', () => {
    const states = Object.fromEntries(november.filter((cell) => cell.day).map((cell) => [cell.day, cell.state]));
    expect(states[8]).toBe('rest');
    expect(states[12]).toBe('absent');
    expect(states[13]).toBe('present');
    expect(daysWorked(november)).toBe(30 - 5 - 2);
  });

  it('leaves the days still to come blank — they are not worked yet', () => {
    const halfway = monthGrid(2026, 10, [], 15);
    expect(halfway.find((cell) => cell.day === 16)?.state).toBe('blank');
    expect(daysWorked(halfway)).toBe(15 - 3);
  });
});

describe('amountDue', () => {
  it('is days times the rate, less the advance, and never negative', () => {
    expect(amountDue(23, 60_000, 150_000)).toBe(1_230_000);
    expect(amountDue(1, 60_000, 150_000)).toBe(0);
  });
});

describe('detailsOf', () => {
  it('fills in what a demo worker does not say', () => {
    expect(detailsOf('w2').dailyRate).toBe(60_000);
    expect(detailsOf('w1').dailyRate).toBe(95_000);
  });
});

describe('MemberPage', () => {
  it('shows the profile, the month and what is owed', () => {
    renderWithProviders(<MemberPage memberId="w3" />);
    expect(screen.getByRole('heading', { name: 'Sami Gharbi' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Appeler' }).getAttribute('href')).toBe('tel:+21620000000');
    expect(screen.getByText('23 jours')).toBeTruthy();
    expect(screen.getByText('12 novembre : Absent')).toBeTruthy();
    expect(screen.getByText("Pont de l'oued")).toBeTruthy();
  });

  it('says so when the worker does not exist', () => {
    renderWithProviders(<MemberPage memberId="nope" />);
    expect(screen.getByText("Cet ouvrier n'existe pas.")).toBeTruthy();
  });

  it('is reached from the roll call, beside each row', () => {
    renderWithProviders(<TeamPage />);
    expect(screen.getByRole('link', { name: 'Voir la fiche de Hedi Jaziri' }).getAttribute('href')).toBe('/team/w4');
  });
});
