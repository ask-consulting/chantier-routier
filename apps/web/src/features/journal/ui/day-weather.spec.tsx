import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOURNAL_ERRORS, JournalWeather, type IJournalDay } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { DayWeather } from './day-weather';

const DAY_URL = '/worksites/w-1/journal/2026-12-05';
const DAY: IJournalDay = {
  worksiteId: 'w-1',
  date: '2026-12-05',
  version: 3,
  weather: null,
  badWeatherDay: false,
  badWeatherReason: null,
  facts: { present: 0, absent: 0, notRecorded: 0, attendanceValidated: false, equipment: 0, deliveries: [] },
  entries: [],
  closedAt: null,
  closedByLabel: null,
};

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

const put = () => api.history.put.map((request) => JSON.parse(request.data as string));

describe('the day’s weather and its closing', () => {
  it('sends the weather against the version read — a day of bad weather only with its reason', async () => {
    api.onPut(`${DAY_URL}/weather`).reply(200, { ...DAY, version: 4, weather: JournalWeather.RAIN, badWeatherDay: true, badWeatherReason: 'Pluie' });
    renderWithProviders(<DayWeather worksiteId="w-1" day={DAY} writes closes={false} />);
    fireEvent.change(screen.getByLabelText('Météo du jour'), { target: { value: JournalWeather.RAIN } });
    fireEvent.click(screen.getByLabelText(/Journée d’intempérie/));
    const save = screen.getByRole('button', { name: 'Enregistrer la météo' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Motif de l’intempérie'), { target: { value: 'Pluie toute la matinée' } });
    fireEvent.click(save);

    await waitFor(() => expect(put()).toHaveLength(1));
    expect(put()[0]).toEqual({ weather: 'rain', badWeatherDay: true, badWeatherReason: 'Pluie toute la matinée', version: 3 });
    expect(screen.queryByRole('button', { name: 'Clore la journée' })).toBeNull();
  });

  it('overwrites nothing changed meanwhile: says so, and reads the page again', async () => {
    api.onPut(`${DAY_URL}/weather`).reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'version', code: JOURNAL_ERRORS.weatherChanged, message: 'x' }] });
    const { queryClient } = renderWithProviders(<DayWeather worksiteId="w-1" day={DAY} writes closes={false} />);
    const reread = vi.spyOn(queryClient, 'invalidateQueries');
    fireEvent.change(screen.getByLabelText('Météo du jour'), { target: { value: JournalWeather.SUNNY } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la météo' }));

    expect(await screen.findByText(/Quelqu’un a changé la météo entre-temps/)).toBeTruthy();
    // The worksite's journal read again — this day's page with it.
    expect(reread).toHaveBeenCalledWith({ queryKey: ['journal', 'worksite', 'w-1'] });
  });

  it('closes the day once confirmed, for one who closes days', async () => {
    api.onPost(`${DAY_URL}/close`).reply(200, { ...DAY, closedAt: '2026-12-05T17:00:00.000Z', closedByLabel: 'Sami' });
    renderWithProviders(<DayWeather worksiteId="w-1" day={DAY} writes={false} closes />);
    expect(screen.queryByLabelText('Météo du jour')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clore la journée' }));
    expect(api.history.post).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Clore la journée' }).at(-1)!);
    await waitFor(() => expect(api.history.post).toHaveLength(1));
  });

  it('says a day closed meanwhile', async () => {
    api.onPost(`${DAY_URL}/close`).reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'date', code: JOURNAL_ERRORS.dayClosed, message: 'x' }] });
    renderWithProviders(<DayWeather worksiteId="w-1" day={DAY} writes={false} closes />);
    fireEvent.click(screen.getByRole('button', { name: 'Clore la journée' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Clore la journée' }).at(-1)!);
    expect(await screen.findByText(/La journée a été close entre-temps/)).toBeTruthy();
  });

  it('shows nothing on a closed day, nor to one who neither writes nor closes', () => {
    const closed = renderWithProviders(<DayWeather worksiteId="w-1" day={{ ...DAY, closedAt: '2026-12-05T17:00:00.000Z' }} writes closes />);
    expect(closed.container.textContent).toBe('');
    closed.unmount();
    const reader = renderWithProviders(<DayWeather worksiteId="w-1" day={DAY} writes={false} closes={false} />);
    expect(reader.container.textContent).toBe('');
  });
});
