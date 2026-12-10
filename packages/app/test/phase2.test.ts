import { beforeAll, describe, expect, it } from 'vitest';
import { inspectMedia } from '@stickerkit/core';
import { analyseContent, analyseFrames } from '../src/compress/analyze';
import { encodeAs } from '../src/compress/encode';
import { eachFrameOf } from '../src/compress/frames';
import { masterOf, onlyCompressed } from '../src/compress/master';
import { average, compare, qualityLabel, sampleIndexes } from '../src/compress/measure';
import { NEUTRAL_OUTPUT, normaliseOutput } from '../src/compress/options';
import { buildPalette } from '../src/compress/palette';
import { renderAnimation, webpCandidates } from '../src/compress/pipeline';
import { encodePng } from '../src/compress/png';
import { encodeAvif, encodeBest, encodeStill, fitStill, withQuality, NEUTRAL_STILL } from '../src/compress/still';
import { estimateMoving, measureMoving } from '../src/compress/verify';
import { encodeGifSmall } from '../src/compress/gifout';
import { eachFrame as eachGifFrame, encodeGif, NEUTRAL_GIF, readGif } from '../src/gifedit';
import { corpus } from './helpers/corpus';
import { decodePng } from './helpers/pngDecode';
import { useNodeAvifAndPng, useNodeWebp } from './helpers/webpNode';

beforeAll(() => {
  useNodeWebp();
  useNodeAvifAndPng();
});

const sample = (id: string) => corpus().find((c) => c.id === id)!;
const pixels = (id: string) => {
  const s = sample(id);
  return { rgba: s.frames[0].rgba, width: s.width, height: s.height };
};

describe('what a picture is made of', () => {
  it.each([
    ['flat', 'flat'],
    ['lineart', 'flat'],
    ['pixel', 'pixel'],
    ['photo', 'photo'],
    ['gradient', 'gradient'],
    ['text', 'flat'],
  ])('%s is seen as %s', (id, kind) => {
    const p = pixels(id);
    expect(analyseContent(p.rgba, p.width, p.height).kind).toBe(kind);
  });

  it('a moving picture is as busy as its busiest sample', () => {
    const s = sample('anim-photo');
    expect(['gradient', 'photo']).toContain(analyseFrames(s.frames, s.width, s.height).kind);
    const flat = sample('anim-flat');
    expect(['flat', 'pixel']).toContain(analyseFrames(flat.frames, flat.width, flat.height).kind);
  });

  it('only flat artwork and gradients get more than one way tried', () => {
    const flat = analyseContent(pixels('flat').rgba, 384, 384);
    const photo = analyseContent(pixels('photo').rgba, 384, 384);
    expect(webpCandidates(flat, NEUTRAL_OUTPUT).length).toBeGreaterThan(1);
    expect(webpCandidates(photo, NEUTRAL_OUTPUT)).toHaveLength(1);
  });
});

describe('palettes', () => {
  const two = (v: number) => {
    const a = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < 256; i++) a.set(i % 2 ? [v, v, v, 255] : [255 - v, 0, 0, 255], i * 4);
    return { rgba: a, delay: 10 };
  };

  it('keeps every colour when the picture has few enough', () => {
    const p = buildPalette([two(30), two(200)], 255);
    expect(p.exact).toBeTruthy();
    expect(p.colors.length).toBe(1 + 4);
  });

  it('writes a GIF with a two-colour picture (the colour table never gets smaller than 4)', () => {
    const bytes = encodeGifSmall([two(10), two(10)], 16, 16, { colors: 256, dither: 'none', smoothing: 0, repeats: 0 });
    expect(readGif(bytes)).toMatchObject({ width: 16, count: 2 });
  });

  it('a GIF of flat colours comes back with exactly those colours', () => {
    const bytes = encodeGifSmall([two(77)], 16, 16, { colors: 256, dither: 'none', smoothing: 0, repeats: 0 });
    const frame = [...eachGifFrame(bytes)][0].rgba;
    expect([...frame.slice(0, 8)]).toEqual([178, 0, 0, 255, 77, 77, 77, 255]);
  });

  it('a lower see-through cutoff keeps more soft pixels solid', () => {
    const a = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) a.set([200, 10, 10, 60], i * 4);
    const frame = [{ rgba: a, delay: 10 }];
    const solid = (cutoff: number) => buildPalette(frame, 255, cutoff).colors.length;
    expect(solid(128)).toBe(1); // everything is see-through: no colours at all
    expect(solid(40)).toBe(2); // the red is kept
  });
});

describe('PNG', { timeout: 90_000 }, () => {
  it('a still with few colours-with-opacity is stored as an exact palette, soft edges included', () => {
    const p = pixels('lineart');
    const bytes = encodePng([{ rgba: p.rgba, delay: 0 }], p.width, p.height, { colors: 0, dither: 'none', smoothing: 0, repeats: 0 });
    const back = decodePng(bytes);
    for (let i = 0; i < p.rgba.length; i += 4) {
      if (p.rgba[i + 3] === 0) expect(back.rgba[i + 3]).toBe(0);
      else expect([...back.rgba.slice(i, i + 4)]).toEqual([...p.rgba.slice(i, i + 4)]);
    }
    expect(Buffer.from(bytes.subarray(24, 26)).toString('hex')).toBe('0803'); // 8 bit, palette
  });

  it('keeps a full-colour PNG for a photograph', () => {
    const p = pixels('photo');
    const bytes = encodePng([{ rgba: p.rgba, delay: 0 }], p.width, p.height, { colors: 0, dither: 'none', smoothing: 0, repeats: 0 });
    expect(bytes[25]).toBe(6);
  });

  it('the lossless optimiser never changes a pixel and keeps APNG frames', async () => {
    const p = pixels('pixel');
    const plain = await encodeStill(p, { ...NEUTRAL_STILL, colors: 0 }, 'png', 'search');
    const small = await encodeStill(p, { ...NEUTRAL_STILL, colors: 0 }, 'png', 'final');
    expect(small.bytes.length).toBeLessThan(plain.bytes.length);
    expect([...decodePng(small.bytes).rgba]).toEqual([...decodePng(plain.bytes).rgba]);

    const s = sample('anim-flat');
    const picture = { frames: s.frames.slice(0, 6), width: s.width, height: s.height, repeats: 0 };
    const apng = await encodeAs('apng', picture, { ...NEUTRAL_OUTPUT, lossless: true }, 'final');
    expect(inspectMedia(apng.bytes)).toMatchObject({ animated: true, mime: 'image/png' });
    const text = Buffer.from(apng.bytes).toString('latin1');
    expect(text).toContain('acTL');
    expect(text).toContain('fdAT');
  });
});

describe('quality score', { timeout: 90_000 }, () => {
  const p = () => pixels('photo');

  it('is perfect for identical pictures and says so', () => {
    const q = compare(p().rgba, p().rgba, 384, 384);
    expect(q.ssim).toBe(1);
    expect(q.psnr).toBe(Infinity);
    expect(qualityLabel(q)).toMatch(/Identical/);
  });

  it('falls as a picture is squeezed harder', async () => {
    const q = async (quality: number) => (await withQuality(p(), await encodeStill(p(), { ...NEUTRAL_STILL, quality }, 'webp', 'search'))).quality!;
    const [hi, lo] = [await q(90), await q(15)];
    expect(hi.ssim).toBeGreaterThan(lo.ssim);
    expect(hi.psnr).toBeGreaterThan(lo.psnr);
    expect(hi.ssim).toBeLessThanOrEqual(1);
  });

  it('notices lost soft edges', () => {
    const a = pixels('lineart');
    const hard = new Uint8ClampedArray(a.rgba);
    for (let i = 3; i < hard.length; i += 4) hard[i] = hard[i] < 128 ? 0 : 255;
    expect(compare(a.rgba, hard, a.width, a.height).ssim).toBeLessThan(0.999);
  });

  it('averages and picks sample frames', () => {
    expect(average([])).toBeNull();
    expect(sampleIndexes(2)).toEqual([0, 1]);
    expect(sampleIndexes(24)).toEqual([0, 8, 15, 23]);
  });
});

describe('Best fit for stills', { timeout: 90_000 }, () => {
  it('flat artwork is stored losslessly and smaller than a plain PNG', async () => {
    const p = pixels('flat');
    const plain = await encodeStill(p, { ...NEUTRAL_STILL, colors: 0 }, 'png', 'search');
    let guess = 0;
    const best = await withQuality(p, await encodeBest(p, NEUTRAL_STILL, (b) => (guess = b)));
    expect(best.bytes.length).toBeLessThan(plain.bytes.length * 0.8);
    expect(best.quality!.ssim).toBe(1);
    expect(best.content).toBe('flat');
    // The quick first guess is close to what came out.
    expect(Math.abs(guess - best.bytes.length) / best.bytes.length).toBeLessThan(0.35);
  });

  it('a photograph is stored lossy, at the quality that was asked for', async () => {
    const p = pixels('photo');
    const best = await withQuality(p, await encodeBest(p, { ...NEUTRAL_STILL, quality: 80 }));
    expect(best.detail).toMatch(/WebP 80%/);
    expect(best.bytes.length).toBeLessThan(encodePng([{ rgba: p.rgba, delay: 0 }], 384, 384, { colors: 0, dither: 'none', smoothing: 0, repeats: 0 }).length / 4);
    expect(best.quality!.ssim).toBeGreaterThan(0.95);
  });

  it('a near-lossless choice is honoured by Best fit', async () => {
    const p = pixels('gradient');
    const best = await encodeBest(p, { ...NEUTRAL_STILL, lossless: true, nearLossless: 60 });
    expect(best.detail).toMatch(/near-lossless 60/);
  });

  it('asking for lossless never returns a lossy file', async () => {
    const p = pixels('gradient');
    const best = await withQuality(p, await encodeBest(p, { ...NEUTRAL_STILL, lossless: true }));
    expect(best.quality!.ssim).toBe(1);
  });

  it('near-lossless is smaller than lossless and almost indistinguishable', async () => {
    const p = pixels('gradient');
    const lossless = await encodeStill(p, { ...NEUTRAL_STILL, lossless: true }, 'webp', 'search');
    const near = await withQuality(p, await encodeStill(p, { ...NEUTRAL_STILL, lossless: true, nearLossless: 60 }, 'webp', 'search'));
    expect(near.bytes.length).toBeLessThan(lossless.bytes.length);
    expect(near.detail).toMatch(/near-lossless 60/);
    expect(near.quality!.ssim).toBeGreaterThan(0.98);
  });

  it('fitting under a size tries near-lossless before giving up colours', async () => {
    const p = pixels('gradient');
    const lossless = await encodeStill(p, { ...NEUTRAL_STILL, lossless: true }, 'webp', 'search');
    const found = await fitStill(p, NEUTRAL_STILL, { maxBytes: Math.round(lossless.bytes.length * 0.85), maxSide: null, square: false, formats: ['webp'] });
    expect(found!.fits).toBe(true);
    expect(found!.result.detail).toMatch(/near-lossless|WebP \d+%/);
  });

  it('AVIF makes a valid, small file for a photograph', async () => {
    const p = pixels('photo');
    const out = await encodeAvif(p, 80, 'photo');
    expect(Buffer.from(out.bytes.subarray(4, 12)).toString('latin1')).toBe('ftypavif');
    const webp = await encodeStill(p, { ...NEUTRAL_STILL, quality: 80 }, 'webp', 'search');
    expect(out.bytes.length).toBeLessThan(webp.bytes.length * 1.2);
  });
});

describe('moving pictures', { timeout: 90_000 }, () => {
  const source = () => {
    const s = sample('anim-flat');
    return encodeGif(s.frames.slice(0, 8), s.width, s.height, 0);
  };

  it('auto picks a way that suits flat artwork, keeps the picture, and reports quality and an early estimate', async () => {
    let guess = 0;
    const done = await renderAnimation(source(), { ...NEUTRAL_GIF, out: { ...NEUTRAL_OUTPUT, format: 'webp' } }, { estimate: (b) => (guess = b) });
    expect(done.format).toBe('webp');
    expect(done.content).toMatch(/flat|pixel/);
    expect(done.quality!.ssim).toBeGreaterThan(0.99);
    expect(guess).toBeGreaterThan(0);
    expect(Math.abs(guess - done.bytes.length) / done.bytes.length).toBeLessThan(0.6);
    let n = 0;
    for await (const f of eachFrameOf(done.bytes)) void f, n++;
    expect(n).toBe(8);
  });

  it('mixed frames are never bigger than lossy alone', async () => {
    const s = sample('anim-flat');
    const picture = { frames: s.frames.slice(0, 6), width: s.width, height: s.height, repeats: 0 };
    const lossy = await encodeAs('webp', picture, NEUTRAL_OUTPUT, 'search');
    const mixed = await encodeAs('webp', picture, NEUTRAL_OUTPUT, 'search', {}, { mixed: true });
    expect(mixed.bytes.length).toBeLessThanOrEqual(lossy.bytes.length);
    expect(inspectMedia(mixed.bytes)?.animated).toBe(true);
  });

  it('measures APNG without decoding it', async () => {
    const s = sample('anim-flat');
    const picture = { frames: s.frames.slice(0, 6), width: s.width, height: s.height, repeats: 0 };
    const out = await encodeAs('apng', picture, { ...NEUTRAL_OUTPUT, colors: 64 }, 'search', { sample: [0, 2, 5] });
    const q = await measureMoving(picture, out);
    expect(q!.ssim).toBeGreaterThan(0.9);
  });

  it('the early estimate is within a third for a plain animation', async () => {
    const s = sample('anim-flat');
    const picture = { frames: s.frames, width: s.width, height: s.height, repeats: 0 };
    const o = { ...NEUTRAL_OUTPUT, quality: 75 };
    const guess = await estimateMoving(picture, 'webp', o, {});
    const real = await encodeAs('webp', picture, o, 'search');
    expect(Math.abs(guess - real.bytes.length) / real.bytes.length).toBeLessThan(0.34);
  });
});

describe('options saved by an older version', () => {
  it('fill in the new settings', () => {
    const old = { format: 'webp', lossless: true, quality: 70, colors: 128, dither: 'none', smoothing: 0, fps: null, every: 1, targetBytes: null };
    expect(normaliseOutput(old)).toMatchObject({ nearLossless: 100, alphaCutoff: 128, lossless: true });
    expect(normaliseOutput({ ...old, nearLossless: 55, alphaCutoff: 30 })).toMatchObject({ nearLossless: 55, alphaCutoff: 30 });
  });
});

describe('which file is squeezed from', () => {
  it('a sticker only ever compressed goes back to its original; an edited one does not', () => {
    expect(onlyCompressed(undefined)).toBe(true);
    expect(onlyCompressed({ kind: 'picture', edit: {} })).toBe(true);
    expect(onlyCompressed({ kind: 'picture', edit: { turns: 1 } })).toBe(false);
    expect(onlyCompressed({ kind: 'picture', edit: {}, mask: { width: 1, height: 1, runs: '' } })).toBe(false);
    expect(onlyCompressed({ kind: 'gif', edit: { out: { format: 'webp', quality: 40 } } })).toBe(true);
    expect(onlyCompressed({ kind: 'gif', edit: { speed: 2 } })).toBe(false);
    expect(onlyCompressed({ kind: 'still', edit: {} })).toBe(false);
  });

  it('uses the stored original when there is one, else the file itself', async () => {
    const calls: string[] = [];
    const lib = {
      originalOf: async () => (calls.push('original'), { sticker: {}, bytes: new Uint8Array([1]), animated: true }),
      file: async () => (calls.push('file'), { sticker: {}, bytes: new Uint8Array([2]) }),
    };
    const base = { id: 'a', animated: false } as never;
    expect(await masterOf(lib as never, { ...(base as object), source: 'h', recipe: { kind: 'picture', edit: {} } } as never)).toMatchObject({ fromOriginal: true, animated: true });
    expect(await masterOf(lib as never, { ...(base as object), source: 'h', recipe: { kind: 'picture', edit: { turns: 1 } } } as never)).toMatchObject({ fromOriginal: false });
    expect(await masterOf(lib as never, base)).toMatchObject({ fromOriginal: false });
    expect(calls).toEqual(['original', 'file', 'file']);
  });
});
