import type { DemoMember } from '@/demo';

/** Everyone, or no one: the two shortcuts a roll call needs. */
export function markAll(team: readonly DemoMember[], present: boolean): Set<string> {
  return new Set(present ? team.map((member) => member.id) : []);
}
