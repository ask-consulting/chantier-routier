/**
 * The equipment feature's public surface. Everything else is private, and
 * ESLint says so: `@/features/equipment/*` is a forbidden import path.
 */

export { EquipmentListPage } from './ui/equipment-list-page';
export { EquipmentDetailPage } from './ui/equipment-detail-page';

// For the route, which hands in the worksites feature's picker.
export type { WorksitePicker, WorksitePickerProps } from './ui/equipment-planning';

// For a worksite's page, handed over by the `/worksites/[id]` route.
export { WorksiteEquipment } from './ui/worksite-equipment';

// For other features caching equipment data: under these keys, a change here refreshes them.
export { equipmentKeys } from './api/equipment.keys';
