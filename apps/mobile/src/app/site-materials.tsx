import { Redirect, useLocalSearchParams } from 'expo-router';
import { isWorksiteId } from '@/features/site-materials/model';
import { SiteMaterialsPicker, SiteMaterialsScreen } from '@/features/site-materials/ui/site-materials-screen';

/** The worksite's planned materials — from the menu on one chosen; from a link, a worksite's id or home. */
export default function SiteMaterialsRoute() {
  const { worksite } = useLocalSearchParams<{ worksite?: string }>();
  if (worksite === undefined) {
    return <SiteMaterialsPicker />;
  }
  return isWorksiteId(worksite) ? <SiteMaterialsScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
