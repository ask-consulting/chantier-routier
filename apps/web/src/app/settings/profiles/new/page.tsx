import { ProfileEditor } from '@/features/access';

/** A new profile — from scratch, or from `?from=` another one. */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return <ProfileEditor from={from} />;
}
