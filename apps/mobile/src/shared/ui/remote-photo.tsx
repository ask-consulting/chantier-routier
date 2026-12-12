import { Image, type ImageProps } from 'expo-image';

/**
 * An image of the company's read through a signed link — the one way to show
 * one: for as long as it is on screen, no copy in an image cache. Held by
 * `test/guards/remote-photo.spec.ts`.
 */
export function RemotePhoto({ url, label, ...rest }: { url: string; label: string } & Pick<ImageProps, 'style' | 'contentFit' | 'onError'>) {
  return <Image source={{ uri: url }} cachePolicy="none" accessibilityLabel={label} {...rest} />;
}
