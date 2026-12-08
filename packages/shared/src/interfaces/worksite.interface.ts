import { WorksiteStatus } from '../enums/worksite.enums';
import type { IClientSummary } from './client.interface';

/** Transport representation of a worksite (API response, web/mobile cache). */
export interface IWorksite {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  clientId: string | null;
  /** Enough of the client to name it in a list — the full file is `GET /clients/:id`. */
  client: IClientSummary | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  status: WorksiteStatus;
  /**
   * Optional because the API **omits the field entirely** for a caller without
   * `budget:read` — field staff get the worksite, not its margin.
   *
   * `undefined` therefore means "not allowed to know", while `null` means "no
   * budget set". Two different facts, and worth keeping distinguishable: a UI
   * that renders `null` as "—" is right to do so, and would be wrong to render
   * the same dash for a figure it simply was not shown.
   */
  totalBudget?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

/** Payload to create a worksite. */
export interface ICreateWorksite {
  code: string;
  name: string;
  /** A client of the same organization; `null` detaches it. */
  clientId?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  plannedStartDate?: string | null;
  plannedEndDate?: string | null;
  status?: WorksiteStatus;
  totalBudget?: number | null;
}

/**
 * Payload to change a worksite. Every field optional — `undefined` leaves it,
 * `null` clears it, on the fields that may be empty at all.
 */
export interface IUpdateWorksite {
  /**
   * The `updatedAt` of the copy the change was made on: changed by someone
   * else since, the change is refused (409 `form.errors.stale`) rather than
   * written over theirs. Optional while every client does not send it yet.
   */
  expectedUpdatedAt?: string;
  code?: string;
  name?: string;
  /** A client of the same organization; `null` detaches it. */
  clientId?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  plannedStartDate?: string | null;
  plannedEndDate?: string | null;
  status?: WorksiteStatus;
  totalBudget?: number | null;
}

/** Result of a worksite cost computation (budget vs actual). */
export interface IWorksiteCosts {
  worksiteId: string;
  laborCost: number;
  expensesCost: number;
  /** Σ of each assigned machine's cost over its whole assigned period. */
  equipmentCost: number;
  /** Σ of each delivery line: quantity received × its order line's unit price. */
  purchasesCost: number;
  /** laborCost + expensesCost + equipmentCost + purchasesCost. */
  actualCost: number;
  totalBudget: number | null;
  /** totalBudget - actualCost (positive = under budget, negative = overrun). null when no budget. */
  variance: number | null;
  /**
   * Days worked at no rate — a worker whose rate is still to be set: they
   * count 0 in `laborCost`, which is short by that much. A count, no amount.
   */
  unratedDays: number;
  /**
   * Machines assigned at no price — one whose price was still to be entered
   * when it was booked: they count 0 in `equipmentCost`. A count, no amount.
   */
  unpricedAssignments: number;
}
