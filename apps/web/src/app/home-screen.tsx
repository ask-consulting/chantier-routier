'use client';

import { FeedPage } from '@/features/feed';
import { useAddSheet } from './add-sheet';

/** The feed, with its composer wired to the « + » sheet the layout owns. */
export function HomeScreen() {
  const { open } = useAddSheet();
  return <FeedPage onCompose={open} />;
}
