import type { EquipmentCostInput } from '../equipment/equipment-costs';

/**
 * A machine assigned to a worksite for a fixed period — the link that makes a
 * machine's daily cost part of a worksite's cost.
 *
 * `cost` and `pricing` are money: **omitted entirely** for a caller without
 * `budget:read`.
 */
export interface IEquipmentAssignment {
  id: string;
  organizationId: string;
  equipmentId: string;
  worksiteId: string;
  /** `YYYY-MM-DD`, first day on the worksite. */
  startDate: string;
  /** `YYYY-MM-DD`, last day on the worksite, included. */
  endDate: string;
  /** Calendar days, both ends included. */
  days: number;
  notes: string | null;
  equipment: { id: string; designation: string; typeId: string; fleetNumber: string | null };
  worksite: { id: string; code: string; name: string };
  /**
   * What the machine costs the worksite over the period — stored, computed
   * from `pricing` when the assignment was made or its dates last changed.
   */
  cost?: number;
  /**
   * The machine's pricing as it stood when the assignment was made. A rate
   * changed on the machine since applies to the next assignments, not this one.
   */
  pricing?: EquipmentCostInput;
  createdAt?: string;
  updatedAt?: string;
}

export interface ICreateEquipmentAssignment {
  equipmentId: string;
  worksiteId: string;
  startDate: string;
  endDate: string;
  notes?: string | null;
}

/** Moving an assignment to another worksite, or other dates. The machine stays. */
export interface IUpdateEquipmentAssignment {
  worksiteId?: string;
  startDate?: string;
  endDate?: string;
  notes?: string | null;
}

/**
 * Refusal codes of an assignment, each with its parameters: the client words
 * them in its own language, never the server's sentence.
 *
 * - 409 `alreadyAssigned` on `startDate`, with `params` (`IEquipmentAlreadyAssigned`):
 *   the machine is on another worksite for one of the days.
 */
export const EQUIPMENT_ERRORS = {
  alreadyAssigned: 'equipment.errors.alreadyAssigned',
} as const;

/** The `params` of `EQUIPMENT_ERRORS.alreadyAssigned`. */
export interface IEquipmentAlreadyAssigned {
  /** The other worksite, `CODE Name`; null when the caller's company no longer has it. */
  worksite: string | null;
  /** That assignment's first and last day, `YYYY-MM-DD`. */
  from: string;
  to: string;
}
