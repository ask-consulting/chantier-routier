import { Redirect } from 'expo-router';
import { HSE_READY } from '@/features/hse/hse-ready';
import { ReportScreen } from '@/features/hse/ui/report-screen';

/** A safety report (docs/36 §4) — closed until the API serves it: nothing to open meanwhile. */
export default function HseRoute() {
  return HSE_READY ? <ReportScreen /> : <Redirect href="/" />;
}
