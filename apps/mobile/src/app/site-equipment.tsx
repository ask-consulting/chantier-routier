import { Redirect, useLocalSearchParams } from 'expo-router';
import { isWorksiteId } from '@/features/site-equipment/model';
import { SiteEquipmentPicker, SiteEquipmentScreen } from '@/features/site-equipment/ui/site-equipment-screen';

/** The machines on a worksite — from its page with it, from the menu on one chosen. */
export default function SiteEquipmentRoute() {
  const { worksite } = useLocalSearchParams<{ worksite?: string }>();
  if (worksite === undefined) {
    return <SiteEquipmentPicker />;
  }
  // From a link: a worksite's id, or home — before anything is read or kept.
  return isWorksiteId(worksite) ? <SiteEquipmentScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
