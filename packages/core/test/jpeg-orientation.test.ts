import { describe, expect, it } from 'vitest';
import { jpegOrientation } from '../src/strip';

// SOI, APP1 "Exif" with a one-entry IFD (Orientation = n, big endian), EOI.
function jpegWith(orientation: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...body, 0xff, 0xd9]);
}

describe('jpegOrientation', () => {
  it('reads the EXIF turn', () => {
    for (const n of [1, 3, 6, 8]) expect(jpegOrientation(jpegWith(n))).toBe(n);
  });
  it('is 1 for no note and for other formats', () => {
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
    expect(jpegOrientation(new Uint8Array([1, 2, 3]))).toBe(1);
  });
});
