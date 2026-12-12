import { useCallback, useEffect, useRef } from 'react';
import { discardFile } from '@/shared/offline/photo-store';
import { preparePhoto, type PreparedPhoto } from './prepare-photo';

/**
 * `preparePhoto` for a screen: the camera's original — its EXIF and position —
 * gone whether the copy was made or not, and `null` when the screen was left
 * meanwhile, an expired session included: nobody would hold the copy, it goes too.
 */
export function usePreparePhoto() {
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  return useCallback(async (taken: { uri: string; width?: number; height?: number }): Promise<PreparedPhoto | null> => {
    try {
      const ready = await preparePhoto(taken);
      if (!left.current) {
        return ready;
      }
      discardFile(ready.uri);
      return null;
    } finally {
      discardFile(taken.uri);
    }
  }, []);
}
