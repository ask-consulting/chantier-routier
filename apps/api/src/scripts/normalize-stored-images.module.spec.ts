import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { decodesFully } from './normalize-stored-images.module';

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .png({ compressionLevel: 9 })
    .toBuffer();

describe('decodesFully', () => {
  it('opens an ordinary photo', async () => {
    expect(await decodesFully(await png(64, 48))).toBe(true);
  });

  it('does not open a cut-off file', async () => {
    const whole = await png(64, 48);
    expect(await decodesFully(whole.subarray(0, whole.length - 30))).toBe(false);
  });

  it('does not decode an image past 50 megapixels', async () => {
    expect(await decodesFully(await png(7100, 7100))).toBe(false);
    expect(await decodesFully(await png(7000, 7000))).toBe(true);
  }, 30_000);
});
