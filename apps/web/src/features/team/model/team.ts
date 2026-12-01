/**
 * The morning roll call: who is on the worksite today.
 *
 * **No API yet** — see `features/feed/model/feed.ts` for why the screens come
 * first. The roll call lives in component state and is forgotten on reload.
 */

export type TeamTone = 'info' | 'success' | 'signal' | 'neutral';

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  tone: TeamTone;
}

export const DEMO_WORKSITE = 'Route RR 117';

export const DEMO_TEAM: readonly TeamMember[] = [
  { id: 'w1', name: 'Karim Ben Salah', role: 'Chef de chantier', tone: 'info' },
  { id: 'w2', name: 'Mohamed Trabelsi', role: 'Conducteur de niveleuse', tone: 'signal' },
  { id: 'w3', name: 'Sami Gharbi', role: 'Maçon', tone: 'success' },
  { id: 'w4', name: 'Hedi Jaziri', role: 'Manœuvre', tone: 'neutral' },
  { id: 'w5', name: 'Nabil Ayari', role: 'Chauffeur poids lourd', tone: 'info' },
  { id: 'w6', name: 'Walid Mejri', role: 'Manœuvre', tone: 'signal' },
];

/** Who the foreman usually finds there at 7 o'clock — the starting point, not the answer. */
export const DEMO_PRESENT: readonly string[] = ['w1', 'w2', 'w3', 'w5'];

/** Flips one person: present becomes absent and back. Returns a new set. */
export function togglePresence(present: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(present);
  if (!next.delete(id)) {
    next.add(id);
  }
  return next;
}

/** Everyone, or no one: the two shortcuts a roll call needs on a full day and on a rainy one. */
export function markAll(team: readonly TeamMember[], present: boolean): Set<string> {
  return new Set(present ? team.map((member) => member.id) : []);
}

/** What a profile shows beyond the roll call. Amounts in millimes, as the API stores them. */
export interface MemberDetails {
  phone: string;
  dailyRate: number;
  advance: number;
  /** Days of the month this person was expected and did not come. */
  absentDays: readonly number[];
  worksites: readonly { name: string; since: string; current: boolean }[];
}

const DEFAULT_DETAILS: MemberDetails = {
  phone: '+216 20 000 000',
  dailyRate: 60_000,
  advance: 0,
  absentDays: [],
  worksites: [{ name: DEMO_WORKSITE, since: '2026-09-02', current: true }],
};

export const DEMO_DETAILS: Readonly<Record<string, Partial<MemberDetails>>> = {
  w1: { dailyRate: 95_000 },
  w3: {
    absentDays: [12, 20],
    advance: 150_000,
    worksites: [
      { name: DEMO_WORKSITE, since: '2026-09-02', current: true },
      { name: "Pont de l'oued", since: '2026-03-01', current: false },
    ],
  },
  w4: { dailyRate: 45_000, absentDays: [5, 6, 19], advance: 150_000 },
};

export function detailsOf(id: string): MemberDetails {
  return { ...DEFAULT_DETAILS, ...DEMO_DETAILS[id] };
}

export type DayState = 'present' | 'absent' | 'rest' | 'blank';

export interface DayCell {
  day: number | null;
  state: DayState;
}

/**
 * A month as a calendar grid starting on Monday: blanks before the 1st, then
 * each day present, absent, or a day of rest (Sunday by default).
 *
 * Only days up to `today` count as worked: the end of the month has not
 * happened yet, and painting it green would pay for it.
 */
export function monthGrid(
  year: number,
  month: number,
  absentDays: readonly number[],
  today: number = Number.POSITIVE_INFINITY,
  restWeekday = 0,
): DayCell[] {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const leading = (first + 6) % 7;
  const cells: DayCell[] = Array.from({ length: leading }, () => ({ day: null, state: 'blank' }));
  const absent = new Set(absentDays);
  for (let day = 1; day <= length; day += 1) {
    const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
    const state: DayState =
      weekday === restWeekday ? 'rest' : day > today ? 'blank' : absent.has(day) ? 'absent' : 'present';
    cells.push({ day, state });
  }
  return cells;
}

export function daysWorked(cells: readonly DayCell[]): number {
  return cells.filter((cell) => cell.state === 'present').length;
}

/** What is owed for the month: days × rate, less what was already advanced. Never below zero. */
export function amountDue(days: number, dailyRate: number, advance: number): number {
  return Math.max(0, days * dailyRate - advance);
}
