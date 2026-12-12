import { Image, type ImageStyle, type StyleProp } from 'react-native';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';

const ON_THE_PHONE = /^(file|content):/;

/**
 * A photo just taken, still on the phone — the one way to show one. Any other
 * address shows nothing: an image read through a signed link has `RemotePhoto`.
 * Held by `eslint-images.js`.
 *
 * `content:` is let through too: an Android picker may give one. To be seen on a
 * real phone, and taken off if none ever does.
 */
export function TakenPhoto({ photo, label, style }: { photo: PreparedPhoto; label: string; style: StyleProp<ImageStyle> }) {
  if (!ON_THE_PHONE.test(photo.uri)) {
    return null;
  }
  return <Image source={{ uri: photo.uri }} style={style} accessibilityLabel={label} />;
}
