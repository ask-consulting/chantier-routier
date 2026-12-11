import { Redirect, useLocalSearchParams } from 'expo-router';
import { isWorksiteId } from '@/features/site-costs/model';
import { SiteCostsPicker, SiteCostsScreen } from '@/features/site-costs/ui/site-costs-screen';

/** A worksite's costs — from the menu on one chosen; from a link, a worksite's id or home. */
export default function SiteCostsRoute() {
  const { worksite } = useLocalSearchParams<{ worksite?: string }>();
  if (worksite === undefined) {
    return <SiteCostsPicker />;
  }
  return isWorksiteId(worksite) ? <SiteCostsScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
