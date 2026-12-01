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
