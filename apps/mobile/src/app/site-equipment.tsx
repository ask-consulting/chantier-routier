import { useLocalSearchParams } from 'expo-router';
import { SiteEquipmentPicker, SiteEquipmentScreen } from '@/features/site-equipment/ui/site-equipment-screen';

/** The machines on a worksite — from its page with it, from the menu on one chosen. */
export default function SiteEquipmentRoute() {
  const { worksite } = useLocalSearchParams<{ worksite?: string }>();
  return worksite ? <SiteEquipmentScreen worksiteId={worksite} /> : <SiteEquipmentPicker />;
}
