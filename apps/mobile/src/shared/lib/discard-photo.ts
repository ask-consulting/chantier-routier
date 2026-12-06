import { File } from 'expo-file-system';

/**
 * A photo the app no longer needs, gone from the phone: the camera's original
 * (its EXIF, position first, with it) once prepared, a prepared one replaced
 * or sent. Never the person's gallery: only what the app itself made.
 */
export function discardPhoto(uri: string | null | undefined): void {
  if (!uri) {
    return;
  }
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Already gone, or not ours: nothing more to do.
  }
}
