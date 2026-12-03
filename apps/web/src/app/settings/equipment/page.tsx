import { EquipmentListPage } from '@/features/equipment';
import { WorksiteSelect } from '@/features/worksites';

/** The fleet, and its bookings across worksites — the worksites feature hands its picker over. */
export default function Page() {
  return <EquipmentListPage WorksitePicker={WorksiteSelect} />;
}
