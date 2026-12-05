import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

/** The long side of a photo sent: enough to read a delivery note, light enough for a weak network. */
export const PHOTO_LONG_SIDE = 1600;
export const PHOTO_QUALITY = 0.7;

export interface PreparedPhoto {
  uri: string;
  name: string;
}

/**
 * A photo made ready to send, on the phone: re-encoded as a JPEG — which leaves
 * behind what the camera wrote around the image, the position first — and
 * brought down to {@link PHOTO_LONG_SIDE} on its long side when larger. The API
 * cleans again what it receives; this spares the network and the storage.
 */
export async function preparePhoto(photo: { uri: string; width?: number; height?: number }): Promise<PreparedPhoto> {
  const { width = 0, height = 0 } = photo;
  const resize =
    Math.max(width, height) > PHOTO_LONG_SIDE
      ? [{ resize: width >= height ? { width: PHOTO_LONG_SIDE } : { height: PHOTO_LONG_SIDE } }]
      : [];
  const result = await manipulateAsync(photo.uri, resize, { compress: PHOTO_QUALITY, format: SaveFormat.JPEG });
  return { uri: result.uri, name: `note-${Date.now()}.jpg` };
}
