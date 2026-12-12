import { notFound } from 'next/navigation';
import { RequireSession } from '@/features/auth';
import { EQUIPMENT_LOGS_READY } from '@/features/equipment-logs';
import { EquipmentLogsScreen } from '../worksite-screens';

/** The current worksite's equipment log (docs/30 §12.1). Not found while its flag is closed. */
export default function Page() {
  if (!EQUIPMENT_LOGS_READY) {
    notFound();
  }
  return (
    <RequireSession>
      <EquipmentLogsScreen />
    </RequireSession>
  );
}
