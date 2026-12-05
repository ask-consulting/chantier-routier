import type { DemoNotification, NotificationKind } from '@/preview';

export type NotificationFilter = 'all' | 'todo' | 'alerts';

export const FILTER_LABELS: Record<NotificationFilter, string> = { all: 'Toutes', todo: 'À faire', alerts: 'Alertes' };

const ALERTS: ReadonlySet<NotificationKind> = new Set(['alert', 'stock']);

export function filterNotifications(list: readonly DemoNotification[], filter: NotificationFilter): DemoNotification[] {
  if (filter === 'todo') {
    return list.filter((item) => item.action !== undefined);
  }
  if (filter === 'alerts') {
    return list.filter((item) => ALERTS.has(item.kind));
  }
  return [...list];
}

/** « Nouvelles », then « Plus tôt » — the order inside each kept. */
export function splitByRead(list: readonly DemoNotification[]) {
  return { unread: list.filter((item) => !item.read), read: list.filter((item) => item.read) };
}

export function unreadCount(list: readonly DemoNotification[]): number {
  return list.filter((item) => !item.read).length;
}

export function markRead(list: readonly DemoNotification[], id?: string): DemoNotification[] {
  return list.map((item) => (id === undefined || item.id === id ? { ...item, read: true } : item));
}
