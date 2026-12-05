import type { Tone } from '@/shared/theme/tokens';

/**
 * Demonstration data for every screen, until the app talks to the API.
 *
 * One folder on purpose: the day the API is wired, this folder is deleted and
 * the compiler lists every screen that still reads from it. The same invented
 * worksites, people and posts as the web's demonstration, so both apps tell the
 * same story. Nothing here is real, and every screen says so.
 */

export type Health = 'ok' | 'late' | 'control';

export interface DemoPhase {
  label: string;
  progress: number;
}

export interface DemoWorksite {
  id: string;
  name: string;
  short: string;
  code: string;
  client: string;
  place: string;
  progress: number;
  plannedProgress: number;
  health: Health;
  delayDays: number;
  memberCount: number;
  spent: number;
  budget: number;
  phases: DemoPhase[];
  next: { date: string; label: string } | null;
  /** Something was posted since the reader last looked. */
  fresh: boolean;
}

const roadPhases = (done: number, current: number): DemoPhase[] =>
  ['Terrassement', 'Couche de fondation', 'Couche de base', 'Bordures', 'Revêtement'].map((label, index) => ({
    label,
    progress: index < done ? 100 : index === done ? current : 0,
  }));

export const WORKSITES: readonly DemoWorksite[] = [
  {
    id: 'rr117', name: 'Route RR 117', short: 'RR 117', code: 'RR-117', client: 'Batimed SARL', place: 'Sfax',
    progress: 62, plannedProgress: 60, health: 'ok', delayDays: 0, memberCount: 16,
    spent: 184_500_000, budget: 320_000_000, phases: roadPhases(2, 70),
    next: { date: '4 déc.', label: 'Imprégnation PK 12' }, fresh: true,
  },
  {
    id: 'oliviers', name: 'Lotissement Les Oliviers', short: 'Les Oliviers', code: 'LO-03', client: 'Promo Sahel', place: 'Monastir',
    progress: 34, plannedProgress: 45, health: 'late', delayDays: 3, memberCount: 9,
    spent: 96_200_000, budget: 410_000_000, phases: roadPhases(1, 60),
    next: { date: '7 déc.', label: 'Pose des bordures T2' }, fresh: true,
  },
  {
    id: 'villa', name: 'Villa Ben Amor', short: 'Villa Ben Amor', code: 'VB-07', client: 'M. Ben Amor', place: 'La Marsa',
    progress: 88, plannedProgress: 85, health: 'control', delayDays: 0, memberCount: 6,
    spent: 211_000_000, budget: 240_000_000,
    phases: [
      { label: 'Gros œuvre', progress: 100 },
      { label: 'Second œuvre', progress: 100 },
      { label: 'Façades', progress: 90 },
      { label: 'Finitions', progress: 40 },
    ],
    next: { date: '9 déc.', label: 'Contrôle des garde-corps' }, fresh: true,
  },
];

export interface Person {
  name: string;
  tone: Tone;
}

interface PostBase {
  id: string;
  worksiteId: string;
  author: Person;
  minutesAgo: number;
  text: string;
  likes: number;
  comments: number;
}

export type DemoPost = PostBase &
  (
    | { kind: 'photo'; photoCaption: string }
    | { kind: 'attendance'; present: number; expected: number }
    | { kind: 'delivery'; material: string; received: number; planned: number; unit: string }
    | { kind: 'alert'; title: string }
  );

export const POSTS: readonly DemoPost[] = [
  {
    id: 'p1', kind: 'photo', worksiteId: 'rr117', author: { name: 'Karim Ben Salah', tone: 'info' }, minutesAgo: 120,
    text: "Couche de base terminée sur 300 m, du PK 12 au PK 12+300. On attaque l'imprégnation demain matin.",
    photoCaption: 'Couche de base, PK 12', likes: 12, comments: 3,
  },
  {
    id: 'p2', kind: 'attendance', worksiteId: 'rr117', author: { name: 'Sami Gharbi', tone: 'success' }, minutesAgo: 190,
    text: 'Pointage du matin fait.', present: 14, expected: 16, likes: 4, comments: 0,
  },
  {
    id: 'p3', kind: 'alert', worksiteId: 'oliviers', author: { name: 'Chantia', tone: 'neutral' }, minutesAgo: 300,
    title: 'Pose des bordures : 3 jours de retard',
    text: "Fin prévue le 4 décembre, fin estimée le 7. L'équipe attend la livraison des bordures T2.", likes: 1, comments: 5,
  },
  {
    id: 'p4', kind: 'delivery', worksiteId: 'rr117', author: { name: 'Nabil Ayari', tone: 'info' }, minutesAgo: 1500,
    text: 'Deuxième camion de gravier livré.', material: 'Gravier 0/31,5', received: 120, planned: 200, unit: 't',
    likes: 6, comments: 1,
  },
  {
    id: 'p5', kind: 'photo', worksiteId: 'villa', author: { name: 'Hedi Jaziri', tone: 'neutral' }, minutesAgo: 1700,
    text: 'Enduit de la façade nord fini. Reste la peinture et les garde-corps.', photoCaption: 'Façade nord',
    likes: 9, comments: 2,
  },
];

export interface DemoMember {
  id: string;
  name: string;
  role: string;
  tone: Tone;
}

export const TEAM_WORKSITE = 'Route RR 117';

export const TEAM: readonly DemoMember[] = [
  { id: 'w1', name: 'Karim Ben Salah', role: 'Chef de chantier', tone: 'info' },
  { id: 'w2', name: 'Mohamed Trabelsi', role: 'Conducteur de niveleuse', tone: 'signal' },
  { id: 'w3', name: 'Sami Gharbi', role: 'Maçon', tone: 'success' },
  { id: 'w4', name: 'Hedi Jaziri', role: 'Manœuvre', tone: 'neutral' },
  { id: 'w5', name: 'Nabil Ayari', role: 'Chauffeur poids lourd', tone: 'info' },
  { id: 'w6', name: 'Walid Mejri', role: 'Manœuvre', tone: 'signal' },
];

export const PRESENT_THIS_MORNING: readonly string[] = ['w1', 'w2', 'w3', 'w5'];

/** The person holding the phone, until there is a session. */
export const ME: Person & { role: string } = { name: 'Karim Ben Salah', tone: 'info', role: 'Chef de chantier' };

export interface DemoComment {
  id: string;
  author: Person;
  minutesAgo: number;
  text: string;
  /** Sits indented under the comment before it. */
  reply?: boolean;
  photoCaption?: string;
}

export const COMMENTS: Readonly<Record<string, readonly DemoComment[]>> = {
  p1: [
    { id: 'c1', author: { name: 'Mohamed Trabelsi', tone: 'signal' }, minutesAgo: 95, text: 'Belle surface. La niveleuse repart sur le PK 13 demain ?' },
    { id: 'c2', author: { name: 'Karim Ben Salah', tone: 'info' }, minutesAgo: 80, text: "Oui, à 7 h, après l'imprégnation.", reply: true },
    { id: 'c3', author: { name: 'Sami Gharbi', tone: 'success' }, minutesAgo: 30, text: 'Je prépare les bordures du PK 13.' },
  ],
  p3: [
    { id: 'c4', author: { name: 'Sami Gharbi', tone: 'success' }, minutesAgo: 120, text: 'Le fournisseur dit que le camion part de Sousse demain matin.' },
    { id: 'c5', author: { name: 'Karim Ben Salah', tone: 'info' }, minutesAgo: 60, text: 'On peut avancer le caniveau du lot 4 en attendant ?', reply: true },
    { id: 'c6', author: { name: 'Sami Gharbi', tone: 'success' }, minutesAgo: 58, text: "Oui, j'y mets Hedi et Walid dès demain.", reply: true },
    { id: 'c7', author: { name: 'Nabil Ayari', tone: 'info' }, minutesAgo: 40, text: 'Voilà le bon de commande signé.', photoCaption: 'Bon de commande' },
    { id: 'c8', author: { name: 'Mohamed Trabelsi', tone: 'signal' }, minutesAgo: 12, text: 'La niveleuse est libre jeudi si besoin.' },
  ],
  p4: [{ id: 'c9', author: { name: 'Karim Ben Salah', tone: 'info' }, minutesAgo: 1400, text: 'Bien reçu, merci Nabil.' }],
  p5: [
    { id: 'c10', author: { name: 'Karim Ben Salah', tone: 'info' }, minutesAgo: 1600, text: 'Propre. La peinture commence quand ?' },
    { id: 'c11', author: { name: 'Hedi Jaziri', tone: 'neutral' }, minutesAgo: 1550, text: 'Lundi, si le temps tient.', reply: true },
  ],
};

export type NotificationKind = 'validate' | 'comment' | 'alert' | 'stock' | 'like';

export interface DemoNotification {
  id: string;
  kind: NotificationKind;
  who: string;
  tone: Tone;
  text: string;
  minutesAgo: number;
  read: boolean;
  /** Where tapping it goes. */
  href: string;
  action?: 'Valider' | 'Voir';
}

export const NOTIFICATIONS: readonly DemoNotification[] = [
  { id: 'n1', kind: 'validate', who: 'Sami Gharbi', tone: 'success', text: 'a pointé 14 ouvriers sur Route RR 117.', minutesAgo: 12, read: false, href: '/team', action: 'Valider' },
  { id: 'n2', kind: 'comment', who: 'Nabil Ayari', tone: 'info', text: 'a commenté : « Voilà le bon de commande signé. »', minutesAgo: 40, read: false, href: '/posts/p3' },
  { id: 'n3', kind: 'alert', who: 'Lotissement Les Oliviers', tone: 'danger', text: 'La pose des bordures a 3 jours de retard.', minutesAgo: 120, read: false, href: '/posts/p3' },
  { id: 'n4', kind: 'validate', who: 'Hedi Jaziri', tone: 'neutral', text: 'demande une avance de 150 DT.', minutesAgo: 1500, read: true, href: '/team/w4', action: 'Voir' },
  { id: 'n5', kind: 'stock', who: 'Route RR 117', tone: 'signal', text: "Il reste 15 t d'émulsion : de quoi tenir 2 jours.", minutesAgo: 1600, read: true, href: '/' },
  { id: 'n6', kind: 'like', who: 'Mohamed Trabelsi', tone: 'signal', text: 'et 11 autres aiment ta photo de la couche de base.', minutesAgo: 4000, read: true, href: '/posts/p1' },
];

/** What a worker's page shows beyond the roll call. Amounts in millimes. */
export interface MemberDetails {
  phone: string;
  dailyRate: number;
  advance: number;
  /** Days of the month this person was expected and did not come. */
  absentDays: readonly number[];
  worksites: readonly { name: string; since: string; current: boolean }[];
}

export const MEMBER_DEFAULTS: MemberDetails = {
  phone: '+216 20 000 000',
  dailyRate: 60_000,
  advance: 0,
  absentDays: [],
  worksites: [{ name: TEAM_WORKSITE, since: '2 sept. 2026', current: true }],
};

export const MEMBER_DETAILS: Readonly<Record<string, Partial<MemberDetails>>> = {
  w1: { dailyRate: 95_000 },
  w3: {
    absentDays: [12, 20],
    advance: 150_000,
    worksites: [
      { name: TEAM_WORKSITE, since: '2 sept. 2026', current: true },
      { name: "Pont de l'oued", since: '1er mars 2026', current: false },
    ],
  },
  w4: { dailyRate: 45_000, absentDays: [5, 6, 19], advance: 150_000 },
};

/**
 * Orders waiting on site, as a foreman receives them: what is coming and how
 * much, never what it cost — the API withholds prices from him too.
 */
export interface DemoOrderLine {
  id: string;
  label: string;
  unit: string;
  ordered: number;
  /** Already received by earlier deliveries. */
  delivered: number;
}

export interface DemoOrder {
  id: string;
  reference: string;
  supplier: string;
  worksiteId: string;
  expected: string;
  lines: DemoOrderLine[];
}

export const OPEN_ORDERS: readonly DemoOrder[] = [
  {
    id: 'po7', reference: 'BC-2026-0007', supplier: 'Carrière Ben Arous', worksiteId: 'rr117', expected: '5 déc.',
    lines: [
      { id: 'po7-1', label: 'Grave concassée 0/31,5', unit: 't', ordered: 200, delivered: 120 },
      { id: 'po7-2', label: 'Sable 0/4', unit: 'm3', ordered: 30, delivered: 0 },
    ],
  },
  {
    id: 'po9', reference: 'BC-2026-0009', supplier: 'Bitumes du Sahel', worksiteId: 'rr117', expected: '8 déc.',
    lines: [{ id: 'po9-1', label: 'Émulsion cationique', unit: 't', ordered: 12, delivered: 0 }],
  },
  {
    id: 'po11', reference: 'BC-2026-0011', supplier: 'Bordures Monastir', worksiteId: 'oliviers', expected: '7 déc.',
    lines: [{ id: 'po11-1', label: 'Bordure T2', unit: 'm', ordered: 450, delivered: 0 }],
  },
];
