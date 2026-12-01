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
