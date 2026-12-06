import { cleanup, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JournalWeather } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { siteToday } from '../model/journal-view';
import { JournalTodayCard } from './journal-today-card';

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('today’s journal on the worksite’s home', () => {
  it('says today’s weather and notes, and leads to today’s page', async () => {
    const today = siteToday();
    api.onGet(`/worksites/w-1/journal?from=${today}&to=${today}`).reply(200, [
      { date: today, weather: JournalWeather.WIND, badWeatherDay: false, entryCount: 2, incidentCount: 1, lateCount: 0, closedAt: null },
    ]);
    renderWithProviders(<JournalTodayCard worksiteId="w-1" />);

    expect(await screen.findByText('2 notes')).toBeTruthy();
    expect(screen.getByText(/Vent/)).toBeTruthy();
    expect(screen.getByText('1 incident')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir la page du jour' }).getAttribute('href')).toBe(`/journal?date=${today}`);
  });
});
