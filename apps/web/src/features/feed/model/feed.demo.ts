import type { FeedComment, FeedPost, FeedTodo, FeedWorksite } from './feed';

/**
 * Demonstration data, until the API stores posts.
 *
 * The screens are being built before their back end, on purpose: the look is
 * settled first, then the API is shaped by what the screens turned out to need.
 * Everything here is invented — names, places, amounts — and the page says so.
 */

export const DEMO_WORKSITES: readonly FeedWorksite[] = [
  { id: 'rr117', name: 'Route RR 117', short: 'RR 117', code: 'RR', tone: 'info', progress: 62, late: false, fresh: true },
  { id: 'oliviers', name: 'Lotissement Les Oliviers', short: 'Les Oliviers', code: 'LO', tone: 'success', progress: 34, late: true, fresh: true },
  { id: 'villa', name: 'Villa Ben Amor', short: 'Villa Ben Amor', code: 'VB', tone: 'signal', progress: 88, late: false, fresh: true },
  { id: 'pont', name: "Pont de l'oued", short: "Pont de l'oued", code: 'PO', tone: 'neutral', progress: 100, late: false, fresh: false },
];

export const DEMO_POSTS: readonly FeedPost[] = [
  {
    id: 'p1',
    kind: 'photo',
    worksiteId: 'rr117',
    author: { name: 'Karim Ben Salah', tone: 'info' },
    minutesAgo: 120,
    text: "Couche de base terminée sur 300 m, du PK 12 au PK 12+300. On attaque l'imprégnation demain matin.",
    photoCaption: 'Couche de base, PK 12',
    likes: 12,
    comments: 3,
  },
  {
    id: 'p2',
    kind: 'attendance',
    worksiteId: 'rr117',
    author: { name: 'Sami Gharbi', tone: 'success' },
    minutesAgo: 190,
    text: 'Pointage du matin fait.',
    present: 14,
    expected: 16,
    likes: 4,
    comments: 0,
  },
  {
    id: 'p3',
    kind: 'alert',
    worksiteId: 'oliviers',
    author: { name: 'Chantia', tone: 'neutral' },
    minutesAgo: 300,
    title: 'Pose des bordures : 3 jours de retard',
    text: "Fin prévue le 4 décembre, fin estimée le 7. L'équipe attend la livraison des bordures T2.",
    likes: 1,
    comments: 5,
  },
  {
    id: 'p4',
    kind: 'delivery',
    worksiteId: 'rr117',
    author: { name: 'Nabil Ayari', tone: 'info' },
    minutesAgo: 1500,
    text: 'Deuxième camion de gravier livré.',
    material: 'Gravier 0/31,5',
    received: 120,
    planned: 200,
    unit: 't',
    likes: 6,
    comments: 1,
  },
  {
    id: 'p5',
    kind: 'photo',
    worksiteId: 'villa',
    author: { name: 'Hedi Jaziri', tone: 'neutral' },
    minutesAgo: 1700,
    text: 'Enduit de la façade nord fini. Reste la peinture et les garde-corps.',
    photoCaption: 'Façade nord',
    likes: 9,
    comments: 2,
  },
];

export const DEMO_TODOS: readonly FeedTodo[] = [
  { id: 't1', who: { name: 'Sami Gharbi', tone: 'success' }, text: 'Pointage de RR 117 : 14 présents', action: 'validate' },
  { id: 't2', who: { name: 'Hedi Jaziri', tone: 'neutral' }, text: 'Demande une avance de 150 DT', action: 'review' },
  { id: 't3', who: { name: 'Route RR 117', tone: 'signal' }, text: "Émulsion : 2 jours de stock", action: 'order' },
];

export const DEMO_COMMENTS: Readonly<Record<string, readonly FeedComment[]>> = {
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

/** The progress steps a post can report on its task, in percent. */
export const PROGRESS_STEPS = [25, 50, 70, 90, 100] as const;
