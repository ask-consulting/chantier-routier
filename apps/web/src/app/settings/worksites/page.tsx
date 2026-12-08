import { ClientSelect } from '@/features/clients';
import { WorksiteListPage } from '@/features/worksites';

/** Every worksite of the company — the clients feature hands its picker to the form. */
export default function Page() {
  return <WorksiteListPage ClientPicker={ClientSelect} />;
}
