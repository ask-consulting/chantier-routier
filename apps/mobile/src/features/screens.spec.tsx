import { fireEvent, render, screen } from '@testing-library/react-native';
import { NOTIFICATIONS } from '@/preview';
import { picked, resetMocks, router } from '@/test/mocks';
import { categoryLabel, validateExpense } from './expenses/model/expense';
import { ExpenseScreen } from './expenses/ui/expense-screen';
import { filterNotifications, markRead, splitByRead, unreadCount } from './notifications/model/notifications';
import { NotificationsScreen } from './notifications/ui/notifications-screen';
import { amountDue, daysWorked, detailsOf, monthGrid } from './team/model/team';
import { MemberScreen } from './team/ui/member-screen';

beforeEach(resetMocks);

describe('expenses', () => {
  it('names the first thing missing, in the order the form asks', () => {
    expect(validateExpense({ amount: '', category: null, worksiteId: null })).toBe('amount');
    expect(validateExpense({ amount: '10', category: null, worksiteId: null })).toBe('category');
    expect(validateExpense({ amount: '10', category: 'fuel', worksiteId: null })).toBe('worksite');
    expect(validateExpense({ amount: '10', category: 'fuel', worksiteId: 'rr117' })).toBeNull();
    expect(categoryLabel('advance')).toBe('Avance ouvrier');
  });

  it('asks for an amount, then for what it was for, then records it', async () => {
    await render(<ExpenseScreen />);
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(screen.getByText(/Indiquez un montant valide/)).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Montant'), '350,5');
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(screen.getByText('Choisissez à quoi correspond la dépense.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Carburant'));
    await fireEvent.press(screen.getByText('De ma poche'));
    await fireEvent.press(screen.getByText('Villa Ben Amor'));
    await fireEvent.press(screen.getByText('Enregistrer la dépense'));
    expect(screen.getByText(/350,500 DT enregistrée : Carburant/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('photographs the receipt, and keeps it when the camera is cancelled', async () => {
    picked.photos = [{ uri: 'file:///recu.jpg', name: 'recu.jpg' }];
    await render(<ExpenseScreen />);
    await fireEvent.press(screen.getByText('Prendre'));
    expect(screen.getByLabelText('Photo du reçu')).toBeTruthy();
    expect(screen.getByText('Reçu photographié')).toBeTruthy();

    picked.photos = [];
    await fireEvent.press(screen.getByText('Refaire'));
    expect(screen.getByText('Reçu photographié')).toBeTruthy();
  });
});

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

describe('team', () => {
  it('builds November 2026 from Monday, with Sundays at rest and the absences', () => {
    const november = monthGrid(2026, 10, [12, 20]);
    expect(november.slice(0, 6).every((cell) => cell.day === null)).toBe(true);
    expect(november[6]).toEqual({ day: 1, state: 'rest' });
    expect(daysWorked(november)).toBe(30 - 5 - 2);
    expect(monthGrid(2026, 10, [], 15).find((cell) => cell.day === 16)?.state).toBe('blank');
  });

  it('owes days × rate less the advance, never below zero, and fills in defaults', () => {
    expect(amountDue(23, 60_000, 150_000)).toBe(1_230_000);
    expect(amountDue(1, 60_000, 150_000)).toBe(0);
    expect(detailsOf('w2').dailyRate).toBe(60_000);
    expect(detailsOf('w1').dailyRate).toBe(95_000);
  });

  it("shows a worker's month, what is owed, and lets you call", async () => {
    await render(<MemberScreen id="w3" />);
    expect(screen.getByText('Sami Gharbi')).toBeTruthy();
    expect(screen.getByText('23 jours')).toBeTruthy();
    expect(screen.getByLabelText('12 novembre : absent')).toBeTruthy();
    expect(screen.getByText("Pont de l'oued")).toBeTruthy();
    await fireEvent.press(screen.getByText('Appeler'));
  });

  it('says so when the worker does not exist', async () => {
    await render(<MemberScreen id="nope" />);
    expect(screen.getByText("Cet ouvrier n'existe pas.")).toBeTruthy();
  });
});
