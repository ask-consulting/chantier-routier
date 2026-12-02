'use client';

import { FeedPage } from '@/features/feed';
import { useAddSheet } from './add-sheet';

/** The activity feed — demonstration data until posts are stored —, with its composer wired to the « + » sheet the layout owns. */
export function FeedScreen() {
  const { open } = useAddSheet();
  return <FeedPage onCompose={open} />;
}
