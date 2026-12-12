import { useCallback, useEffect, useRef } from 'react';
import { discardFile } from '@/shared/offline/photo-store';
import type { PreparedPhoto } from './prepare-photo';

/**
 * The prepared photos a form holds: gone when it is left. `handOver` runs what
 * moves them to a queue — theirs from then on, even left meanwhile. One the
 * phone could not move is the form's again, or goes if nobody is there to hold it.
 */
export function useFormPhotos(photos: readonly PreparedPhoto[]) {
  const mine = useRef(photos);
  const moving = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    mine.current = photos;
  });
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (!moving.current) {
        mine.current.forEach((photo) => discardFile(photo.uri));
      }
    };
  }, []);
  return useCallback(async (move: () => Promise<void>) => {
    moving.current = true;
    try {
      await move();
    } finally {
      moving.current = false;
      if (left.current) {
        // Those moved are no longer there: only the others go.
        mine.current.forEach((photo) => discardFile(photo.uri));
      }
    }
  }, []);
}
