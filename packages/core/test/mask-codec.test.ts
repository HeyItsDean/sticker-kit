import { describe, expect, test } from 'vitest';
import { decodeMask, encodeMask, fromBase64, toBase64 } from '../src/mask-codec';

describe('mask codec', () => {
  test('round-trips masks of every shape', () => {
    const cases = [
      new Uint8Array(0),
      new Uint8Array(1).fill(255),
      new Uint8Array(1000).fill(255),
      Uint8Array.from({ length: 500 }, (_, i) => (i % 7 === 0 ? 255 : 0)),
      Uint8Array.from({ length: 300 }, (_, i) => (i * 37) % 256),
      new Uint8Array(70_000).fill(0),
    ];
    for (const mask of cases) expect(Array.from(decodeMask(encodeMask(mask), mask.length))).toEqual(Array.from(mask));
  });

  test('stores a big plain mask in a few bytes', () => {
    const mask = new Uint8Array(1024 * 1024);
    mask.fill(255, 300_000, 700_000);
    expect(encodeMask(mask).length).toBeLessThan(20);
  });

  test('rejects runs that do not fit the size', () => {
    const runs = encodeMask(new Uint8Array(10).fill(255));
    expect(() => decodeMask(runs, 9)).toThrow(/damaged/);
    expect(() => decodeMask(runs, 11)).toThrow(/damaged/);
    expect(() => decodeMask(Uint8Array.from([255, 200]), 100)).toThrow(/damaged/);
  });

  test('base64 round-trips', () => {
    const bytes = Uint8Array.from({ length: 50_000 }, (_, i) => i % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});
