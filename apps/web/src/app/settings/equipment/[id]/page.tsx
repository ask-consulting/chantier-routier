import { EquipmentDetailPage } from '@/features/equipment';
import { WorksiteSelect } from '@/features/worksites';

/** One machine: its form and its planning — the worksites feature hands its picker over. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EquipmentDetailPage id={id} WorksitePicker={WorksiteSelect} />;
}
