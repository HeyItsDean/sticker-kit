import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { exportBackup } from '../src/backup';
import { embedMeta, xmp } from '../src/embed';
import { Library } from '../src/library';
import { inspectMedia } from '../src/media';
import { stripLottie, stripMetadata } from '../src/strip';
import { fixture } from './helpers';

const t = (s: string) => [...s].map((c) => c.charCodeAt(0));
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(s);
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const chunk = (type: string, data: number[]) => [...u32(data.length), ...t(type), ...data, 0, 0, 0, 0];
const GPS = 'GPSLatitude=48.8584N secret-place';
let dbCount = 0;

describe('PNG', () => {
  const png = fixture('still.png');
  const dirty = (extra: number[]) => Uint8Array.from([...png.subarray(0, 33), ...extra, ...png.subarray(33)]);
  test.each([
    ['tEXt', [...t('Comment\0'), ...t(GPS)]],
    ['iTXt', [...t('XML:com.adobe.xmp\0\0\0\0\0'), ...t(GPS)]],
    ['zTXt', [...t('k\0\0'), ...t(GPS)]],
    ['eXIf', t(GPS)],
    ['tIME', [7, 232, 1, 2, 3, 4, 5]],
    ['caBX', t(GPS)], // content credentials
    ['prVW', t(GPS)], // vendor chunk nobody has heard of
  ])('drops %s', (type, data) => {
    const bytes = dirty(chunk(type, data));
    expect(has(bytes, 'secret-place') || type === 'tIME').toBe(true);
    const clean = stripMetadata(bytes, { mime: 'image/png' });
    expect(has(clean, 'secret-place')).toBe(false);
    expect(clean).toEqual(png);
  });
  test('drops bytes after the end of the picture', () => {
    const clean = stripMetadata(Uint8Array.from([...png, ...t(GPS)]), { mime: 'image/png' });
    expect(clean).toEqual(png);
  });
});

describe('JPEG', () => {
  const jpg = fixture('photo.jpg');
  const app = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload];
  const inject = (parts: number[][]) => Uint8Array.from([...jpg.subarray(0, 2), ...parts.flat(), ...jpg.subarray(2)]);
  test.each([
    ['XMP', app(0xe1, [...t('http://ns.adobe.com/xap/1.0/\0'), ...t(GPS)])],
    ['comment', app(0xfe, t(GPS))],
    ['MPF', app(0xe2, [...t('MPF\0'), ...t(GPS)])],
    ['Photoshop IRB', app(0xed, [...t('Photoshop 3.0\0'), ...t(GPS)])],
    ['vendor APP5', app(0xe5, t(GPS))],
    ['JFXX thumbnail', app(0xe0, [...t('JFXX\0\x10'), ...t(GPS)])],
  ])('drops %s', (_n, segment) => {
    const bytes = inject([segment]);
    expect(has(bytes, 'secret-place')).toBe(true);
    const clean = stripMetadata(bytes, { mime: 'image/jpeg' });
    expect(has(clean, 'secret-place')).toBe(false);
    expect(inspectMedia(clean)).toEqual(inspectMedia(jpg));
  });
  test('drops a picture appended after the end', () => {
    const clean = stripMetadata(Uint8Array.from([...jpg, ...t(GPS)]), { mime: 'image/jpeg' });
    expect(has(clean, 'secret-place')).toBe(false);
    expect(clean).toEqual(jpg);
  });
  test('keeps the colour profile and works on progressive files', () => {
    const icc = app(0xe2, [...t('ICC_PROFILE\0'), 1, 1, 1, 2, 3]);
    const clean = stripMetadata(inject([icc]), { mime: 'image/jpeg' });
    expect(has(clean, 'ICC_PROFILE')).toBe(true);
    const prog = fixture('progressive.jpg');
    expect(stripMetadata(prog, { mime: 'image/jpeg' })).toEqual(prog);
  });
});

describe('GIF and WebP', () => {
  test('GIF: comment, XMP, plain text and trailing bytes go; loop stays', () => {
    const gif = fixture('anim.gif');
    const at = 13 + (gif[10] & 0x80 ? 3 * (2 << (gif[10] & 7)) : 0);
    const xmpExt = [0x21, 0xff, 11, ...t('XMP DataXMP'), 4, ...t(GPS.slice(0, 4)), 0];
    const comment = [0x21, 0xfe, 6, ...t('secret'), 0];
    const dirty = Uint8Array.from([...gif.subarray(0, at), ...xmpExt, ...comment, ...gif.subarray(at), ...t(GPS)]);
    const clean = stripMetadata(dirty, { mime: 'image/gif' });
    expect(has(clean, 'XMP DataXMP')).toBe(false);
    expect(has(clean, 'secret')).toBe(false);
    expect(has(clean, 'secret-place')).toBe(false);
    expect(clean).toEqual(gif);
  });
  test('WebP: unknown chunks and ICC-less extras go, animation stays', () => {
    const anim = fixture('anim.webp');
    expect(stripMetadata(anim, { mime: 'image/webp' })).toEqual(anim);
    const still = fixture('still.webp');
    const extra = [...t('SECR'), ...le32(GPS.length), ...t(GPS), ...(GPS.length & 1 ? [0] : [])];
    const body = Array.from(still.subarray(12));
    const all = [...t('WEBP'), ...body, ...extra];
    const dirty = Uint8Array.from([...t('RIFF'), ...le32(all.length), ...all]);
    const clean = stripMetadata(dirty, { mime: 'image/webp' });
    expect(has(clean, 'secret-place')).toBe(false);
    expect(inspectMedia(clean)).toEqual(inspectMedia(still));
  });
});

/** Puts a user-data box with a GPS tag into the moov of an MP4 (and fixes the sizes). */
function mp4WithLocation(src: Uint8Array): Uint8Array {
  const moovAt = [...src].findIndex((_, i) => i >= 4 && String.fromCharCode(...src.subarray(i, i + 4)) === 'moov') - 4;
  const size = new DataView(src.buffer, src.byteOffset).getUint32(moovAt);
  const udta = [...u32(16 + GPS.length), ...t('udta'), ...u32(8 + GPS.length), ...t('\xa9xyz'), ...t(GPS)];
  const out = [...src.subarray(0, moovAt), ...u32(size + udta.length), ...src.subarray(moovAt + 4, moovAt + size), ...udta, ...src.subarray(moovAt + size)];
  return Uint8Array.from(out);
}

describe('video', () => {
  test('MP4: location box and creation times are blanked, picture and sound untouched', () => {
    for (const name of ['sound.mp4', 'silent.mp4']) {
      const dirty = mp4WithLocation(fixture(name));
      expect(has(dirty, 'secret-place')).toBe(true);
      const info = inspectMedia(dirty)!;
      const clean = stripMetadata(dirty, info);
      expect(has(clean, 'secret-place')).toBe(false);
      expect(clean.length).toBe(dirty.length);
      expect(inspectMedia(clean)).toEqual(info);
      // mdat (the picture and sound) is byte for byte the same.
      const mdat = (b: Uint8Array) => {
        const at = Buffer.from(b).indexOf('mdat') - 4;
        return Buffer.from(b.subarray(at, at + new DataView(b.buffer, b.byteOffset).getUint32(at)));
      };
      expect(mdat(clean).equals(mdat(dirty))).toBe(true);
    }
  });
  test('MP4: header times are zero', () => {
    const clean = stripMetadata(fixture('sound.mp4'), { mime: 'video/mp4' });
    const at = Buffer.from(clean).indexOf('mvhd') + 4;
    expect([...clean.subarray(at + 4, at + 12)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('WebM: Title, writing app, dates and Tags are voided; still plays', () => {
    for (const name of ['sound.webm', 'silent.webm']) {
      const src = fixture(name);
      const clean = stripMetadata(src, { mime: 'video/webm' });
      expect(clean.length).toBe(src.length);
      for (const word of ['Lavf', 'libwebm', 'Lavc', 'ffmpeg', 'Title']) expect(has(clean, word)).toBe(false);
      expect(inspectMedia(clean)).toEqual(inspectMedia(src));
    }
  });
});

describe('Lottie', () => {
  test('author, description and generator notes go', () => {
    const json = JSON.stringify({ v: '5.5.2', fr: 30, layers: [], meta: { g: 'LottieFiles', a: 'Jane Doe', d: 'my house', k: 'home', tc: '#fff' } });
    const clean = new TextDecoder().decode(stripLottie(new TextEncoder().encode(json)));
    expect(clean).not.toMatch(/Jane|house|LottieFiles/);
    expect(JSON.parse(clean).fr).toBe(30);
  });
});

describe('everything stored or sent is clean', () => {
  const dirty = () => {
    const png = fixture('still.png');
    return Uint8Array.from([...png.subarray(0, 33), ...chunk('tEXt', [...t('Comment\0'), ...t(GPS)]), ...png.subarray(33)]);
  };
  test('import, stored copy and backup have no private details', async () => {
    const lib = new Library({ name: `privacy-${++dbCount}` });
    const [id] = (await lib.add([{ name: 'a.png', bytes: dirty() }])).added;
    expect(has((await lib.file(id))!.bytes, 'secret-place')).toBe(false);
    // An older sticker stored before stripping was always on: the backup still cleans it.
    const hash = (await lib.file(id))!.sticker.hash;
    await lib.db.blobs.put({ hash, bytes: dirty() });
    const files = unzipSync(await exportBackup(lib));
    for (const bytes of Object.values(files)) expect(has(bytes, 'secret-place')).toBe(false);
  });
  test('an edit original is cleaned when attached', async () => {
    const lib = new Library({ name: `privacy-${++dbCount}` });
    const [id] = (await lib.add([{ name: 'a.png', bytes: fixture('still.webp') }])).added;
    await lib.attachSource(id, dirty(), { kind: 'picture', edit: {} });
    const original = await lib.originalOf(id);
    expect(has(original!.bytes, 'secret-place')).toBe(false);
  });
});

describe('writing what the person typed', () => {
  const described = { name: 'Wave <hi>', alt: 'A hand waving', tags: ['hello', 'friendly'], emoji: ['👋'], author: 'Sam', license: 'cc-by', sourceUrl: '' };
  test('xmp holds only the set fields', () => {
    const x = xmp({ name: 'Wave', tags: [] });
    expect(x).toContain('Wave');
    expect(x).not.toMatch(/<dc:creator|<dc:description|<dc:subject|UsageTerms/);
    expect(xmp(described)).toContain('Wave &lt;hi&gt;');
    expect(xmp(described)).toContain('CC BY');
  });
  test('PNG, JPEG, WebP carry it and still read; GIF and video do not change', () => {
    for (const name of ['still.png', 'photo.jpg', 'still.webp', 'lossy.webp', 'anim.webp']) {
      const src = fixture(name);
      const info = inspectMedia(src)!;
      const out = embedMeta(src, info, described);
      expect(has(out, 'A hand waving')).toBe(true);
      expect(inspectMedia(out)).toEqual(info);
      // Nothing private came with it, and stripping again removes it all.
      expect(has(stripMetadata(out, info), 'A hand waving')).toBe(false);
      expect(inspectMedia(stripMetadata(out, info))).toEqual(info);
    }
    for (const name of ['anim.gif', 'sound.mp4']) {
      const src = fixture(name);
      expect(embedMeta(src, inspectMedia(src)!, described)).toBe(src);
    }
  });
  test('a PNG chunk has a valid checksum', () => {
    const src = fixture('still.png');
    const out = embedMeta(src, inspectMedia(src)!, { name: 'x' });
    const at = Buffer.from(out).indexOf('iTXt') - 4;
    const len = new DataView(out.buffer, out.byteOffset).getUint32(at);
    const stored = new DataView(out.buffer, out.byteOffset).getUint32(at + 8 + len);
    let c = 0xffffffff;
    for (const byte of out.subarray(at + 4, at + 8 + len)) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    expect((c ^ 0xffffffff) >>> 0).toBe(stored);
  });
});

describe('describing many stickers', () => {
  test('tags are added, other fields replace, unnamed fields stay', async () => {
    const lib = new Library({ name: `privacy-${++dbCount}` });
    const { added } = await lib.add([{ name: 'a.png', bytes: fixture('still.png') }, { name: 'b.gif', bytes: fixture('anim.gif') }], { tags: ['old'] });
    await lib.setMeta(added[0], { alt: 'keep me' });
    expect(await lib.describeMany(added, { addTags: ['new'], author: 'Sam', license: 'cc0' })).toBe(2);
    for (const id of added) {
      const { sticker } = (await lib.file(id))!;
      expect(sticker.tags).toEqual(expect.arrayContaining(['old', 'new']));
      expect(sticker).toMatchObject({ author: 'Sam', license: 'cc0' });
    }
    expect((await lib.file(added[0]))!.sticker.alt).toBe('keep me');
  });
});
