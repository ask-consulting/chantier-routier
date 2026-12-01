/**
 * What happened that concerns the reader: something to validate, a reply, a
 * delay, a stock running low.
 *
 * **No API yet** — see `features/feed/model/feed.ts`. Reading one marks it read
 * for as long as the page stays open.
 */

export type NotificationKind = 'validate' | 'comment' | 'alert' | 'stock' | 'like';
export type NotificationTone = 'info' | 'success' | 'signal' | 'neutral' | 'danger';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  who: string;
  tone: NotificationTone;
  text: string;
  minutesAgo: number;
  read: boolean;
  /** Where tapping it goes. */
  href: string;
  /** The button it carries, when there is something to do. */
  action?: 'validate' | 'review';
}

export type NotificationFilter = 'all' | 'todo' | 'alerts';

const ALERT_KINDS: ReadonlySet<NotificationKind> = new Set(['alert', 'stock']);

export function filterNotifications(
  list: readonly AppNotification[],
  filter: NotificationFilter,
): AppNotification[] {
  if (filter === 'todo') {
    return list.filter((item) => item.action !== undefined);
  }
  if (filter === 'alerts') {
    return list.filter((item) => ALERT_KINDS.has(item.kind));
  }
  return [...list];
}

/** « Nouvelles » for what was not yet read, « Plus tôt » for the rest — the order inside each is kept. */
export function splitByRead(list: readonly AppNotification[]): {
  unread: AppNotification[];
  read: AppNotification[];
} {
  return { unread: list.filter((item) => !item.read), read: list.filter((item) => item.read) };
}

export function unreadCount(list: readonly AppNotification[]): number {
  return list.filter((item) => !item.read).length;
}

export const DEMO_NOTIFICATIONS: readonly AppNotification[] = [
  { id: 'n1', kind: 'validate', who: 'Sami Gharbi', tone: 'success', text: 'a pointé 14 ouvriers sur Route RR 117.', minutesAgo: 12, read: false, href: '/team', action: 'validate' },
  { id: 'n2', kind: 'comment', who: 'Nabil Ayari', tone: 'info', text: 'a commenté : « Voilà le bon de commande signé. »', minutesAgo: 40, read: false, href: '/posts/p3' },
  { id: 'n3', kind: 'alert', who: 'Lotissement Les Oliviers', tone: 'danger', text: 'La pose des bordures a 3 jours de retard.', minutesAgo: 120, read: false, href: '/posts/p3' },
  { id: 'n4', kind: 'validate', who: 'Hedi Jaziri', tone: 'neutral', text: 'demande une avance de 150 DT.', minutesAgo: 1500, read: true, href: '/team/w4', action: 'review' },
  { id: 'n5', kind: 'stock', who: 'Route RR 117', tone: 'signal', text: "Il reste 15 t d'émulsion : de quoi tenir 2 jours.", minutesAgo: 1600, read: true, href: '/' },
  { id: 'n6', kind: 'like', who: 'Mohamed Trabelsi', tone: 'signal', text: 'et 11 autres aiment ta photo de la couche de base.', minutesAgo: 4000, read: true, href: '/posts/p1' },
];

/** For the bell's badge, until the API counts them. */
export const DEMO_UNREAD = unreadCount(DEMO_NOTIFICATIONS);
