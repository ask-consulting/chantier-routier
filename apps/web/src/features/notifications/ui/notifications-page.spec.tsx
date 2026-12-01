import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import {
  DEMO_NOTIFICATIONS,
  DEMO_UNREAD,
  filterNotifications,
  splitByRead,
  unreadCount,
} from '../model/notifications';
import { NotificationsPage } from './notifications-page';

afterEach(cleanup);

describe('the notifications model', () => {
  it('keeps the ones to act on, or the alerts', () => {
    expect(filterNotifications(DEMO_NOTIFICATIONS, 'todo').every((item) => item.action)).toBe(true);
    expect(filterNotifications(DEMO_NOTIFICATIONS, 'alerts').map((item) => item.kind)).toEqual(['alert', 'stock']);
    expect(filterNotifications(DEMO_NOTIFICATIONS, 'all')).toHaveLength(DEMO_NOTIFICATIONS.length);
  });

  it('splits unread from read and counts them', () => {
    const { unread, read } = splitByRead(DEMO_NOTIFICATIONS);
    expect(unread.length + read.length).toBe(DEMO_NOTIFICATIONS.length);
    expect(unreadCount(DEMO_NOTIFICATIONS)).toBe(unread.length);
    expect(DEMO_UNREAD).toBe(3);
  });
});

describe('NotificationsPage', () => {
  function section(name: string) {
    return screen.getByRole('region', { name });
  }

  it('puts the unread ones first, each a link to what it is about', () => {
    renderWithProviders(<NotificationsPage />);
    const fresh = section('Nouvelles');
    expect(within(fresh).getAllByRole('link')).toHaveLength(3);
    expect(within(fresh).getAllByText('Non lue')).toHaveLength(3);
    expect(within(fresh).getByRole('link', { name: /Nabil Ayari/ }).getAttribute('href')).toBe('/posts/p3');
  });

  it('marks one read when it is opened', () => {
    renderWithProviders(<NotificationsPage />);
    fireEvent.click(within(section('Nouvelles')).getByRole('link', { name: /Nabil Ayari/ }));
    expect(within(section('Nouvelles')).getAllByRole('link')).toHaveLength(2);
    expect(within(section('Plus tôt')).getByRole('link', { name: /Nabil Ayari/ })).toBeTruthy();
  });

  it('marks everything read at once, then has nothing left to mark', () => {
    renderWithProviders(<NotificationsPage />);
    const markAll = screen.getByRole('button', { name: 'Tout marquer comme lu' }) as HTMLButtonElement;
    fireEvent.click(markAll);
    expect(screen.queryByRole('region', { name: 'Nouvelles' })).toBeNull();
    expect(markAll.disabled).toBe(true);
  });

  it('filters down to what needs doing, with its button', () => {
    renderWithProviders(<NotificationsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'À faire' }));
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(within(links[0]!).getByText('Valider')).toBeTruthy();
  });
});
