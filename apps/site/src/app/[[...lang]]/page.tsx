import { notFound } from 'next/navigation';
import { Landing } from '@/components/landing';
import { LegalPageView } from '@/components/legal-page';
import { routeOf } from '@/lib/languages';

export default async function Page({ params }: { params: Promise<{ lang?: string[] }> }) {
  const route = routeOf((await params).lang);
  if (!route) {
    notFound();
  }
  return route.page === 'home' ? <Landing lang={route.lang} /> : <LegalPageView lang={route.lang} page={route.page} />;
}
