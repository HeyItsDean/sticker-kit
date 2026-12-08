import { describe, expect, test } from 'vitest';
import { inspectMedia } from '../src/media';
import { sha256Hex } from '../src/hash';
import { fixture } from './helpers';

describe('inspectMedia', () => {
  test.each([
    ['still.png', 'image/png', 'png', false],
    ['anim.png', 'image/png', 'png', true],
    ['still.gif', 'image/gif', 'gif', false],
    ['anim.gif', 'image/gif', 'gif', true],
    ['still.webp', 'image/webp', 'webp', false],
    ['lossy.webp', 'image/webp', 'webp', false],
    ['lossy-opaque.webp', 'image/webp', 'webp', false],
    ['anim.webp', 'image/webp', 'webp', true],
    ['photo.jpg', 'image/jpeg', 'jpg', false],
    ['progressive.jpg', 'image/jpeg', 'jpg', false],
  ])('reads %s', (name, mime, ext, animated) => {
    expect(inspectMedia(fixture(name))).toEqual({ mime, ext, width: 48, height: 32, animated });
  });

  test('rejects text pretending to be an image', () => {
    expect(inspectMedia(new TextEncoder().encode('<html><script>alert(1)</script></html>'))).toBeNull();
  });

  test.each(['still.png', 'still.gif', 'still.webp', 'photo.jpg'])('rejects a truncated %s header', (name) => {
    expect(inspectMedia(fixture(name).slice(0, 9))).toBeNull();
  });

  test.each(['still.png', 'anim.png', 'still.gif', 'still.webp', 'anim.webp', 'photo.jpg'])(
    'rejects %s cut off halfway',
    (name) => {
      const bytes = fixture(name);
      expect(inspectMedia(bytes.slice(0, Math.floor(bytes.length / 2)))).toBeNull();
    },
  );

  test('rejects empty input', () => {
    expect(inspectMedia(new Uint8Array())).toBeNull();
  });
});

test('sha256Hex hashes the bytes of a view, not its whole buffer', async () => {
  const backing = new TextEncoder().encode('xxabcxx');
  expect(await sha256Hex(backing.subarray(2, 5))).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
