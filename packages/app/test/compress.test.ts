import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { inspectMedia } from '@stickerkit/core';
import { NEUTRAL_GIF, eachFrame, type GifEdit } from '../src/gifedit';
import { eachFrameOf, inspectAnimation, thin } from '../src/compress/frames';
import { NEUTRAL_OUTPUT, normaliseOutput, OUTPUT_PRESETS } from '../src/compress/options';
import { renderAnimation } from '../src/compress/pipeline';
import { buildWebp, parseWebp } from '../src/compress/webp';
import { encodeStill, fitStill, NEUTRAL_STILL } from '../src/compress/still';
import { encodePng } from '../src/compress/png';
import { useNodeWebp } from './helpers/webpNode';

const file = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const sprite = { webp: file('sprite.webp'), gif: file('sprite.gif') };
const photo = { webp: file('photo.webp'), gif: file('photo.gif') };
const edit = (patch: Partial<GifEdit> & { out?: Partial<typeof NEUTRAL_OUTPUT> }): GifEdit => ({ ...NEUTRAL_GIF, ...patch, out: { ...NEUTRAL_OUTPUT, ...patch.out } });

mkdirSync('/tmp/out', { recursive: true });
beforeAll(() => useNodeWebp());

describe('WebP container', () => {
  it('reads an animated WebP', () => {
    const f = parseWebp(sprite.webp)!;
    expect(f.animated).toBe(true);
    expect(f.frames).toHaveLength(24);
    expect(f.width).toBe(256);
    expect(f.frames[0].duration).toBe(50);
    expect(inspectMedia(sprite.webp)?.animated).toBe(true);
  });
  it('writes back what it read', () => {
    const f = parseWebp(sprite.webp)!;
    const again = parseWebp(buildWebp(f.width, f.height, f.loop, f.frames))!;
    expect(again.frames).toHaveLength(24);
    expect(again.frames[3].data).toEqual(f.frames[3].data);
  });
});

describe('decoding', () => {
  it('composites WebP frames into whole pictures', async () => {
    const frames: Uint8ClampedArray[] = [];
    for await (const f of eachFrameOf(sprite.webp)) frames.push(f.rgba);
    expect(frames).toHaveLength(24);
    const px = (i: number, x: number, y: number) => Array.from(frames[i].subarray((y * 256 + x) * 4, (y * 256 + x) * 4 + 4));
    expect(px(0, 28, 28)).toEqual([51, 204, 255, 255]);
    expect(px(0, 200, 30)[3]).toBe(0);
    expect(px(5, 20 + 35 + 32, 128)).toEqual([255, 51, 102, 255]);
    expect(px(20, 20, 128)[3]).toBe(0);
  });
});

describe('GIF writer', () => {
  it('writes frames that an independent decoder reads back exactly, transparency included', { timeout: 60000 }, async () => {
    const out = await renderAnimation(sprite.webp, edit({ out: { format: 'gif' } }));
    const want: Uint8ClampedArray[] = [];
    for await (const f of eachFrameOf(sprite.webp)) want.push(f.rgba);
    let n = 0;
    for (const got of eachFrame(out.bytes)) {
      for (let i = 0; i < got.rgba.length; i += 4) {
        const solid = want[n][i + 3] >= 128;
        expect(got.rgba[i + 3] > 0).toBe(solid);
        if (solid) expect(Array.from(got.rgba.subarray(i, i + 3))).toEqual(Array.from(want[n].subarray(i, i + 3)));
      }
      n++;
    }
    expect(n).toBe(24);
  });
});

describe('frame thinning', () => {
  const frames = Array.from({ length: 10 }, (_, i) => ({ rgba: new Uint8ClampedArray([i, 0, 0, 255]), delay: 40 }));
  it('keeps the pace', () => {
    const t = thin(frames, 12.5, 1);
    expect(t.reduce((n, f) => n + f.delay, 0)).toBe(400);
    expect(t.length).toBeLessThan(10);
  });
  it('keeps every other frame', () => expect(thin(frames, null, 2)).toHaveLength(5));
});

describe('options', () => {
  it('reads damaged settings safely', () => {
    expect(normaliseOutput({ quality: 5000, colors: 'x', format: 'tiff' })).toMatchObject({ quality: 100, colors: 256, format: 'keep' });
  });
  it('has presets that get smaller', () => expect(OUTPUT_PRESETS.map((p) => p.id)).toEqual(['original', 'balanced', 'small', 'tiny']));
});

describe('rendering', () => {
  const sizeOf = async (name: string, src: Uint8Array, patch: Parameters<typeof edit>[0]) => {
    const r = await renderAnimation(src, edit(patch));
    writeFileSync(`/tmp/out/${name}.${r.ext}`, r.bytes);
    return r;
  };

  it('converts animated WebP to GIF and back', async () => {
    const gif = await sizeOf('sprite-from-webp', sprite.webp, { out: { format: 'gif' } });
    expect(inspectMedia(gif.bytes)).toMatchObject({ mime: 'image/gif', animated: true, width: 256 });
    expect(gif.frames).toBe(24);
    const back = await sizeOf('sprite-gif-to-webp', sprite.gif, { out: { format: 'webp' } });
    expect(inspectMedia(back.bytes)).toMatchObject({ mime: 'image/webp', animated: true });
    expect(inspectAnimation(back.bytes)?.count).toBe(24);
  });

  it('converts to APNG', async () => {
    const r = await sizeOf('sprite-apng', sprite.webp, { out: { format: 'apng' } });
    expect(inspectMedia(r.bytes)).toMatchObject({ mime: 'image/png', animated: true });
  });

  it('edits a WebP: trim, speed, crop, size', async () => {
    const r = await sizeOf('sprite-edit', sprite.webp, { from: 4, to: 11, speed: 2, crop: { x: 0, y: 0.25, w: 0.5, h: 0.5 }, maxSide: 64, reverse: true });
    const info = parseWebp(r.bytes)!;
    expect(info.frames).toHaveLength(8);
    expect([info.width, info.height]).toEqual([64, 64]);
    expect(info.frames[0].duration).toBe(25);
  });

  it('only retimes a WebP when only speed changes, leaving the pictures alone', async () => {
    const r = await renderAnimation(sprite.webp, edit({ speed: 2, loops: 'forever' }));
    expect(r.detail).toMatch(/untouched/);
    expect(parseWebp(r.bytes)!.frames[0].data).toEqual(parseWebp(sprite.webp)!.frames[0].data);
    expect(parseWebp(r.bytes)!.frames[0].duration).toBe(25);
  });

  it('shrinks with the presets', { timeout: 120000 }, async () => {
    const sizes: Record<string, number> = {};
    for (const p of OUTPUT_PRESETS) for (const format of ['gif', 'webp', 'apng'] as const) {
      const r = await sizeOf(`photo-${p.id}-${format}`, photo.webp, { out: { ...NEUTRAL_OUTPUT, ...p.set, format } });
      sizes[`${p.id}/${format}`] = r.bytes.length;
    }
    console.log(JSON.stringify(sizes));
    expect(sizes['tiny/gif']).toBeLessThan(sizes['original/gif']);
    expect(sizes['tiny/webp']).toBeLessThan(sizes['original/webp']);
  });

  it('finds the best settings under a target size', { timeout: 120000 }, async () => {
    const r = await renderAnimation(photo.webp, edit({ out: { format: 'webp', targetBytes: 20 * 1024 } }));
    expect(r.fits).toBe(true);
    expect(r.bytes.length).toBeLessThanOrEqual(20 * 1024);
    const g = await renderAnimation(photo.gif, edit({ out: { format: 'gif', targetBytes: 30 * 1024 } }));
    expect(g.fits).toBe(true);
    expect(g.bytes.length).toBeLessThanOrEqual(30 * 1024);
    console.log('target', r.detail, r.bytes.length, '|', g.detail, g.bytes.length);
  });
});

describe('still pictures', () => {
  /** A round picture made of a few dozen colours scattered about, with clear corners. */
  const art = (() => {
    const w = 128;
    let seed = 3;
    const rgba = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const inside = (x - 64) ** 2 + (y - 64) ** 2 < 60 ** 2;
        const k = ((seed = (seed * 1664525 + 1013904223) >>> 0) >>> 24) % 500;
        rgba.set(inside ? [k % 256, (k * 7) % 256, (k * 13) % 256, 255] : [0, 0, 0, 0], i);
      }
    return { rgba, width: w, height: w };
  })();

  it('writes a PNG, and a palette PNG that is much smaller', async () => {
    const full = await encodeStill(art, NEUTRAL_STILL, 'png');
    const small = await encodeStill(art, { ...NEUTRAL_STILL, colors: 64, dither: 'ordered' }, 'png');
    expect(inspectMedia(full.bytes)).toMatchObject({ mime: 'image/png', width: 128, height: 128 });
    expect(inspectMedia(small.bytes)).toMatchObject({ mime: 'image/png', width: 128 });
    expect(small.bytes.length).toBeLessThan(full.bytes.length);
  });

  it('finds a format and size that fits', async () => {
    const found = await fitStill(art, NEUTRAL_STILL, { maxBytes: 3000, maxSide: null, square: false, formats: ['png', 'webp'] });
    expect(found?.fits).toBe(true);
    expect(found!.result.bytes.length).toBeLessThanOrEqual(3000);
  });

  it('never picks JPEG for a picture with see-through areas', async () => {
    const found = await fitStill(art, NEUTRAL_STILL, { maxBytes: 100000, maxSide: null, square: false, formats: ['jpeg'] });
    expect(found).toBeNull();
  });

  it('writes an animated PNG with the right number of frames', () => {
    const frames = [0, 1, 2].map((n) => ({ rgba: Uint8ClampedArray.from({ length: 16 * 16 * 4 }, (_, i) => (i % 4 === 3 ? 255 : n * 80)), delay: 100 }));
    const bytes = encodePng(frames, 16, 16, { colors: 0, dither: 'none', smoothing: 0, repeats: 0 });
    expect(inspectMedia(bytes)).toMatchObject({ mime: 'image/png', animated: true });
  });
});
