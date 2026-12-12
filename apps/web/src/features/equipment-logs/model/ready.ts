import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether the worksite's equipment log shows (docs/30 §12.1). Closed until the
 * back serves `GET /worksites/:id/equipment-logs`: no menu entry, no page, no request.
 */
export const EQUIPMENT_LOGS_READY: boolean = ALL_READY || false;
