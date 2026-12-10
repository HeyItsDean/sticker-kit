import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { importArchive } from '../src/backup';
import { Library } from '../src/library';
import { inspectMedia } from '../src/media';
import { MAX_EDGE, MAX_FRAMES, countFrames, whyUnsafe } from '../src/safety';
import { stripMetadata } from '../src/strip';
import { fixture } from './helpers';

let dbCount = 0;
const newLibrary = () => new Library({ name: `safety-${++dbCount}` });

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: number[]) => [...u32(data.length), ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];

/** A PNG whose header claims any size. Its pixel data is one byte, so it is tiny whatever it claims. */
function claimedPng(width: number, height: number, frames = 0): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32(width), ...u32(height), 8, 6, 0, 0, 0]),
    ...(frames ? chunk('acTL', [...u32(frames), ...u32(0)]) : []),
    ...chunk('IDAT', [0]),
    ...chunk('IEND', []),
  ]);
}

const contains = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(text);

describe('limits on what a file may claim', () => {
  test('a normal sticker passes', () => {
    for (const name of ['still.png', 'anim.gif', 'anim.webp', 'anim.png', 'photo.jpg']) {
      const bytes = fixture(name);
      expect(whyUnsafe(bytes, inspectMedia(bytes)!)).toBeNull();
    }
  });

  test('refuses a tiny file that claims enormous dimensions', () => {
    const bytes = claimedPng(60000, 60000);
    expect(bytes.length).toBeLessThan(100);
    expect(whyUnsafe(bytes, inspectMedia(bytes)!)).toMatch(/taller|Wider/);
    const wide = claimedPng(MAX_EDGE, 5000);
    expect(whyUnsafe(wide, inspectMedia(wide)!)).toMatch(/million pixels/);
  });

  test('refuses too many frames, and frames that add up to too much memory', () => {
    const many = claimedPng(8, 8, MAX_FRAMES + 1);
    expect(countFrames(many, inspectMedia(many)!)).toBe(MAX_FRAMES + 1);
    expect(whyUnsafe(many, inspectMedia(many)!)).toMatch(/frames/);
    const heavy = claimedPng(4000, 4000, 1000);
    expect(whyUnsafe(heavy, inspectMedia(heavy)!)).toMatch(/memory/);
  });

  test('counts the frames of real files', () => {
    expect(countFrames(fixture('anim.gif'), inspectMedia(fixture('anim.gif'))!)).toBeGreaterThan(1);
    expect(countFrames(fixture('anim.webp'), inspectMedia(fixture('anim.webp'))!)).toBeGreaterThan(1);
    expect(countFrames(fixture('anim.png'), inspectMedia(fixture('anim.png'))!)).toBeGreaterThan(1);
  });

  test('adding skips them with a reason and keeps going', async () => {
    const lib = newLibrary();
    const report = await lib.add([
      { name: 'huge.png', bytes: claimedPng(60000, 60000) },
      { name: 'ok.png', bytes: fixture('still.png') },
    ]);
    expect(report.added).toHaveLength(1);
    expect(report.skipped).toEqual([{ name: 'huge.png', reason: expect.stringMatching(/taller|Wider/) }]);
  });
});

describe('files that are not what they say', () => {
  const junk: [string, Uint8Array][] = [
    ['an SVG', strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['HTML named .png', strToU8('<html><script>alert(1)</script></html>')],
    ['an empty file', new Uint8Array()],
    ['random bytes', Uint8Array.from({ length: 5000 }, (_, i) => (i * 7919 + 13) & 255)],
    ['a PNG header and nothing else', fixture('still.png').slice(0, 8)],
    ['a GIF that stops after its header', fixture('anim.gif').slice(0, 20)],
    ['a WebP with a lying length', (() => { const b = fixture('still.webp').slice(); b[4] = 255; b[5] = 255; b[6] = 255; b[7] = 127; return b; })()],
    ['an executable', Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 255, 255, 0, 0])],
  ];
  test.each(junk)('%s is skipped, not stored, and nothing throws', async (_label, bytes) => {
    const lib = newLibrary();
    const report = await lib.add([{ name: 'x.png', bytes }]);
    expect(report.added).toEqual([]);
    expect(report.skipped).toHaveLength(1);
    expect(await lib.list()).toEqual([]);
  });

  test('corrupt pieces anywhere in a good file never throw', async () => {
    const lib = newLibrary();
    for (const name of ['still.png', 'anim.gif', 'anim.webp', 'photo.jpg', 'anim.png']) {
      const good = fixture(name);
      for (let at = 0; at < good.length; at += Math.max(1, Math.floor(good.length / 40))) {
        const bad = good.slice();
        bad[at] ^= 0xff;
        await expect(lib.add([{ name: 'x', bytes: bad }])).resolves.toBeDefined();
      }
    }
  });
});

describe('ZIP bombs', () => {
  test('many entries are refused', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 5001; i++) files[`f${i}.txt`] = new Uint8Array(1);
    await expect(importArchive(newLibrary(), zipSync(files))).rejects.toThrow(/too large/);
  });

  test('a small ZIP that unpacks past the limit is refused, not unpacked', async () => {
    const zip = zipSync({ 'big.png': new Uint8Array(120 * 1024 * 1024), 'big2.png': new Uint8Array(120 * 1024 * 1024) });
    expect(zip.length).toBeLessThan(1024 * 1024);
    const report = await importArchive(newLibrary(), zip, { maxTotalBytes: 50 * 1024 * 1024 }).catch((e: Error) => e);
    // Either refused outright or each over-size entry skipped: never stored.
    if (report instanceof Error) expect(report.message).toMatch(/too large/);
    else expect(report.added).toEqual([]);
  });

  test('an entry that lies about its size is not unpacked past the limit', async () => {
    const real = zipSync({ 'a.png': new Uint8Array(60 * 1024 * 1024) });
    // The directory records say a.png is 100 bytes; the compressed data really holds 60 MB.
    const lie = real.slice();
    const view = new DataView(lie.buffer);
    for (let i = 0; i + 4 < lie.length; i++) {
      const sig = view.getUint32(i, true);
      if (sig === 0x04034b50) view.setUint32(i + 22, 100, true);
      if (sig === 0x02014b50) view.setUint32(i + 24, 100, true);
    }
    const outcome = await importArchive(newLibrary(), lie).catch((e: Error) => e);
    if (outcome instanceof Error) expect(outcome.message).toMatch(/ZIP/);
    else expect(outcome.added).toEqual([]);
  });

  test('a damaged ZIP says so', async () => {
    await expect(importArchive(newLibrary(), Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toThrow(/ZIP/);
  });
});

describe('taking private details out', () => {
  const exifWithGps = (orientation: number) => {
    const tag = (id: number, type: number, count: number, value: number) => [0, id, 0, type, 0, 0, 0, count, 0, value, 0, 0];
    return [
      ...[...'Exif'].map((c) => c.charCodeAt(0)), 0, 0,
      0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8,
      0, 2,
      0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0,
      ...tag(0x8825, 4, 1, 0),
      0, 0, 0, 0,
      ...[...'GPSLatitude=48.8584N'].map((c) => c.charCodeAt(0)),
    ];
  };
  const withApp1 = (jpeg: Uint8Array, data: number[]) => {
    const length = data.length + 2;
    return Uint8Array.from([...jpeg.subarray(0, 2), 0xff, 0xe1, length >> 8, length & 255, ...data, ...jpeg.subarray(2)]);
  };

  test('a JPEG loses its GPS and camera block', () => {
    const dirty = withApp1(fixture('photo.jpg'), exifWithGps(1));
    expect(contains(dirty, 'GPSLatitude')).toBe(true);
    const clean = stripMetadata(dirty, { mime: 'image/jpeg' });
    expect(contains(clean, 'GPSLatitude')).toBe(false);
    expect(contains(clean, 'Exif')).toBe(false);
    expect(inspectMedia(clean)).toEqual(inspectMedia(fixture('photo.jpg')));
  });

  test('a JPEG keeps which way up it goes', () => {
    const clean = stripMetadata(withApp1(fixture('photo.jpg'), exifWithGps(6)), { mime: 'image/jpeg' });
    expect(contains(clean, 'GPSLatitude')).toBe(false);
    const at = Buffer.from(clean).indexOf('Exif');
    expect(at).toBeGreaterThan(0);
    // Orientation entry value, big-endian, 6.
    expect(clean[at + 6 + 8 + 2 + 9]).toBe(6);
    expect(inspectMedia(clean)).not.toBeNull();
  });

  test('a PNG loses its text and EXIF chunks and still reads', () => {
    const png = fixture('still.png');
    const insert = [...chunk('tEXt', [...'Comment\0secret place'].map((c) => c.charCodeAt(0))), ...chunk('eXIf', [1, 2, 3, 4])];
    const dirty = Uint8Array.from([...png.subarray(0, 33), ...insert, ...png.subarray(33)]);
    const clean = stripMetadata(dirty, { mime: 'image/png' });
    expect(contains(dirty, 'secret place')).toBe(true);
    expect(contains(clean, 'secret place')).toBe(false);
    expect(clean).toEqual(png);
  });

  test('a PNG animation keeps its frames', () => {
    const anim = fixture('anim.png');
    expect(stripMetadata(anim, { mime: 'image/png' })).toEqual(anim);
  });

  test('a GIF loses comments but keeps its loop', () => {
    const gif = fixture('anim.gif');
    const comment = [0x21, 0xfe, 6, ...[...'secret'].map((c) => c.charCodeAt(0)), 0];
    const dirty = Uint8Array.from([...gif.subarray(0, 13 + (gif[10] & 0x80 ? 3 * (2 << (gif[10] & 7)) : 0)), ...comment, ...gif.subarray(13 + (gif[10] & 0x80 ? 3 * (2 << (gif[10] & 7)) : 0))]);
    expect(contains(dirty, 'secret')).toBe(true);
    const clean = stripMetadata(dirty, { mime: 'image/gif' });
    expect(contains(clean, 'secret')).toBe(false);
    expect(clean).toEqual(gif);
    expect(inspectMedia(clean)?.animated).toBe(true);
  });

  test('a WebP loses EXIF and XMP and the header stops claiming them', () => {
    const le = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const riffChunk = (type: string, data: number[]) => [...[...type].map((c) => c.charCodeAt(0)), ...le(data.length), ...data, ...(data.length & 1 ? [0] : [])];
    const still = fixture('still.webp');
    const inner = Array.from(still.subarray(12));
    const vp8x = riffChunk('VP8X', [0x0c, 0, 0, 0, 47, 0, 0, 31, 0, 0]);
    const body = [...vp8x, ...inner, ...riffChunk('EXIF', [...'Exif\0\0GPS secret'].map((c) => c.charCodeAt(0))), ...riffChunk('XMP ', [...'<x:xmpmeta/>'].map((c) => c.charCodeAt(0)))];
    const dirty = Uint8Array.from([...[...'RIFF'].map((c) => c.charCodeAt(0)), ...le(body.length + 4), ...[...'WEBP'].map((c) => c.charCodeAt(0)), ...body]);
    expect(inspectMedia(dirty)).not.toBeNull();
    const clean = stripMetadata(dirty, { mime: 'image/webp' });
    expect(contains(clean, 'GPS secret')).toBe(false);
    expect(contains(clean, 'xmpmeta')).toBe(false);
    expect(clean[20] & 0x0c).toBe(0);
    expect(clean[4] | (clean[5] << 8) | (clean[6] << 16)).toBe(clean.length - 8);
    expect(inspectMedia(clean)).toEqual(inspectMedia(dirty));
  });

  test('a file with nothing to remove comes back identical', () => {
    for (const [name, mime] of [['still.webp', 'image/webp'], ['anim.webp', 'image/webp'], ['photo.jpg', 'image/jpeg']] as const) {
      expect(stripMetadata(fixture(name), { mime })).toEqual(fixture(name));
    }
  });

  test('importing strips by default and keeps on request', async () => {
    const dirty = (() => {
      const png = fixture('still.png');
      return Uint8Array.from([...png.subarray(0, 33), ...chunk('tEXt', [...'Author\0someone'].map((c) => c.charCodeAt(0))), ...png.subarray(33)]);
    })();
    const lib = newLibrary();
    const [id] = (await lib.add([{ name: 'a.png', bytes: dirty }])).added;
    expect(contains((await lib.file(id))!.bytes, 'someone')).toBe(false);
    const keeper = newLibrary();
    const [kept] = (await keeper.add([{ name: 'a.png', bytes: dirty }], { keepMetadata: true })).added;
    expect(contains((await keeper.file(kept))!.bytes, 'someone')).toBe(true);
  });
});
