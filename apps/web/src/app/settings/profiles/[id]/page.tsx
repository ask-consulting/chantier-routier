import { ProfileEditor } from '@/features/access';

/** One profile, to change or read. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProfileEditor id={id} />;
}
