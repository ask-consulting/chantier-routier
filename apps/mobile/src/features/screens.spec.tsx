import { fireEvent, render, screen } from '@testing-library/react-native';
import { NOTIFICATIONS } from '@/preview';
import { resetMocks, router } from '@/test/mocks';
import { filterNotifications, markRead, splitByRead, unreadCount } from './notifications/model/notifications';
import { NotificationsScreen } from './notifications/ui/notifications-screen';

beforeEach(resetMocks);

describe('notifications', () => {
  it('filters, splits and counts', () => {
    expect(filterNotifications(NOTIFICATIONS, 'todo').every((item) => item.action)).toBe(true);
    expect(filterNotifications(NOTIFICATIONS, 'alerts').map((item) => item.kind)).toEqual(['alert', 'stock']);
    const { unread, read } = splitByRead(NOTIFICATIONS);
    expect(unread.length + read.length).toBe(NOTIFICATIONS.length);
    expect(unreadCount(markRead(NOTIFICATIONS, 'n1'))).toBe(unreadCount(NOTIFICATIONS) - 1);
    expect(unreadCount(markRead(NOTIFICATIONS))).toBe(0);
  });

  it('puts the unread first, opens one and marks it read', async () => {
    await render(<NotificationsScreen />);
    expect(screen.getByText('Nouvelles')).toBeTruthy();
    expect(screen.getAllByLabelText(/non lue$/)).toHaveLength(3);

    await fireEvent.press(screen.getByLabelText(/^Nabil Ayari/));
    expect(router.push).toHaveBeenCalledWith('/posts/p3');
    expect(screen.getAllByLabelText(/non lue$/)).toHaveLength(2);
  });

  it('marks everything read, and filters down to what needs doing', async () => {
    await render(<NotificationsScreen />);
    await fireEvent.press(screen.getByText('Tout lu'));
    expect(screen.queryByText('Nouvelles')).toBeNull();

    await fireEvent.press(screen.getByText('À faire'));
    expect(screen.getAllByText(/Valider|Voir/)).toHaveLength(2);
    await fireEvent.press(screen.getByText('Alertes'));
    expect(screen.getByText(/La pose des bordures/)).toBeTruthy();
  });
});
