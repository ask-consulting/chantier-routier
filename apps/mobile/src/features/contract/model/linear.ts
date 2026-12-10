import type { IPkStretch } from '@chantia/shared';

/** Where a stretch falls on the line of the whole worksite, in percent from its start: clipped to it, never thinner than a hair. */
export function stretchOnLine(stretch: IPkStretch, extent: IPkStretch): { start: number; width: number } {
  const length = Math.max(1, extent.endM - extent.startM);
  const from = ((Math.max(stretch.startM, extent.startM) - extent.startM) / length) * 100;
  const to = ((Math.min(stretch.endM, extent.endM) - extent.startM) / length) * 100;
  return { start: Math.min(100, Math.max(0, from)), width: Math.max(0.5, to - from) };
}

/** The page size asked: the route's own default. */
export const LINEAR_PAGE_SIZE = 50;
