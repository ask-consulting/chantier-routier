import { Image, type ImageStyle, type StyleProp } from 'react-native';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';

/**
 * A photo just taken, still on the phone — the one way to show one. It takes
 * the prepared photo, not an address: an image read through a signed link
 * cannot be given here, it has `RemotePhoto`. Held by `eslint-images.js`.
 */
export function TakenPhoto({ photo, label, style }: { photo: PreparedPhoto; label: string; style: StyleProp<ImageStyle> }) {
  return <Image source={{ uri: photo.uri }} style={style} accessibilityLabel={label} />;
}
