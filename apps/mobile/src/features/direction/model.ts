import type { IWorksiteFinanceSummary } from '@chantia/shared';

/** A worksite's line, as the phone holds it: in memory only, taken field by field — one the API adds never reaches the cache. */
export type DirectionRow = Pick<
  IWorksiteFinanceSummary,
  'worksiteId' | 'name' | 'budget' | 'costToDate' | 'progress' | 'expectedMargin' | 'plannedEnd' | 'forecastEnd' | 'alertCount' | 'risk'
>;

export const directionRow = (row: IWorksiteFinanceSummary): DirectionRow => ({
  worksiteId: row.worksiteId,
  name: row.name,
  budget: row.budget,
  costToDate: row.costToDate,
  progress: row.progress,
  expectedMargin: row.expectedMargin,
  plannedEnd: row.plannedEnd,
  forecastEnd: row.forecastEnd,
  alertCount: row.alertCount,
  risk: row.risk,
});

/** The end at the present pace, past the one planned. */
export const isLate = ({ plannedEnd, forecastEnd }: DirectionRow): boolean => plannedEnd !== null && forecastEnd !== null && forecastEnd > plannedEnd;
