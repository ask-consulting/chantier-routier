import type { IEquipmentAssignment } from '@chantia/shared';

/**
 * A machine on the worksite, as the phone shows and keeps it: what it is and
 * when it is there — **nothing else**. Taken field by field from the API's
 * assignment (a list of what is kept, never of what is dropped): its cost,
 * the machine's pricing, the notes — which may name a renter or a rate — and
 * whatever the API adds one day never reach the phone's storage.
 */
export interface SiteMachine {
  id: string;
  equipmentId: string;
  designation: string;
  fleetNumber: string | null;
  /** `YYYY-MM-DD`, both included. */
  startDate: string;
  endDate: string;
}

export const siteMachine = (assignment: IEquipmentAssignment): SiteMachine => ({
  id: assignment.id,
  equipmentId: assignment.equipmentId,
  designation: assignment.equipment.designation,
  fleetNumber: assignment.equipment.fleetNumber,
  startDate: assignment.startDate,
  endDate: assignment.endDate,
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = ['id', 'equipmentId', 'designation', 'fleetNumber', 'startDate', 'endDate'];

/** Read back from the phone: exactly these fields, or it is not shown. */
export function isSiteMachine(value: unknown): value is SiteMachine {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const machine = value as Record<string, unknown>;
  return (
    // No field it never writes; each of its own checked below.
    Object.keys(machine).every((key) => FIELDS.includes(key)) &&
    typeof machine.id === 'string' &&
    typeof machine.equipmentId === 'string' &&
    typeof machine.designation === 'string' &&
    (machine.fleetNumber === null || typeof machine.fleetNumber === 'string') &&
    typeof machine.startDate === 'string' &&
    DAY.test(machine.startDate) &&
    typeof machine.endDate === 'string' &&
    DAY.test(machine.endDate)
  );
}

/** A worksite's id as the API gives it: anything else — a link typed by hand, say — reads nothing and keeps nothing. */
export const isWorksiteId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** What the screen shows: the machines, and whether the list stopped before their end. */
export interface SiteMachines {
  machines: SiteMachine[];
  /** More assignments than the phone reads (`PAGES` × `PAGE`): the screen says so. */
  cut: boolean;
}

export type Period = 'now' | 'next' | 'past';

/** On the site's day: there now, to come, or gone in the last thirty days — older ones are left out. */
export function byPeriod(machines: readonly SiteMachine[], today: string, monthAgo: string): Record<Period, SiteMachine[]> {
  const sorted = [...machines].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.designation.localeCompare(b.designation));
  return {
    now: sorted.filter((machine) => machine.startDate <= today && machine.endDate >= today),
    next: sorted.filter((machine) => machine.startDate > today),
    past: sorted.filter((machine) => machine.endDate < today && machine.endDate >= monthAgo).reverse(),
  };
}
