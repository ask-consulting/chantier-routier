import { ClientSelect } from '@/features/clients';
import { DAO_IMPORTS_READY } from '@/features/dao-imports';
import { WorksiteListPage } from '@/features/worksites';

/**
 * Every worksite of the company — the clients feature hands its picker to the
 * form; « Depuis un DAO » is offered once the tender's reading is served.
 */
export default function Page() {
  return <WorksiteListPage ClientPicker={ClientSelect} fromTender={DAO_IMPORTS_READY} />;
}
