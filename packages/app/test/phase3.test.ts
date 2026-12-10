import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gzipSync, zipSync } from 'fflate';
import { readWebm, writeWebm } from '../src/compress/webm';
import { alphaToI420, bleed, rgbaToI420 } from '../src/compress/vp9';
import { LIMITS, LottieError, inspectLottie, looksLikeLottie, readLottie, sanitizeLottie } from '../src/lottie/lottie';
import { makeTgs, readTgs, unsupportedFeatures } from '../src/lottie/tgs';
import { probe } from '../src/platforms/probe';
import { platformById, specFor } from '../src/platforms/profiles';
import { validate } from '../src/platforms/validate';
import { makeFor, whyNot } from '../src/platforms/export';
import { videoSize } from '../src/shrink/webm';
import { videoTarget } from '../src/shrink/presets';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const spec = (id: string, animated = true) => specFor(platformById(id)!, animated)!;
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const text = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));

/** A small but real Lottie: a pink circle that grows and fades. */
const lottie = (o: Record<string, unknown> = {}) => ({
  v: '5.7.0', fr: 60, ip: 0, op: 120, w: 512, h: 512, nm: 'sample', ddd: 0, assets: [],
  layers: [
    {
      ddd: 0, ind: 1, ty: 4, nm: 'dot', sr: 1, ip: 0, op: 120, st: 0, bm: 0,
      ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [256, 256, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 1, k: [{ t: 0, s: [10, 10, 100], i: { x: [0.5], y: [1] }, o: { x: [0.5], y: [0] } }, { t: 119, s: [100, 100, 100] }] } },
      shapes: [{ ty: 'gr', it: [{ ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [200, 200] } }, { ty: 'fl', c: { a: 0, k: [0.9, 0.2, 0.4, 1] }, o: { a: 0, k: 100 } }, { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }] }],
    },
  ],
  ...o,
});

describe('WebM files', () => {
  const frames = Array.from({ length: 5 }, (_, i) => ({ timeMs: i * 33, durationMs: 33, key: i === 0, data: Uint8Array.from([1, 2, 3, i]), alpha: Uint8Array.from([9, 8, i]) }));

  it('writes what it reads back, with the see-through stream', () => {
    const file = readWebm(writeWebm({ width: 512, height: 288, frames }))!;
    expect(file.tracks[0]).toMatchObject({ type: 1, codec: 'V_VP9', width: 512, height: 288, alphaMode: true });
    expect(file.frames).toHaveLength(5);
    expect(Array.from(file.frames[3].data)).toEqual([1, 2, 3, 3]);
    expect(Array.from(file.frames[3].alpha!)).toEqual([9, 8, 3]);
    expect(file.frames.map((f) => f.key)).toEqual([true, false, false, false, false]);
    expect(file.durationMs).toBe(165);
  });

  it('writes plain blocks and no alpha flag when nothing is see-through', () => {
    const file = readWebm(writeWebm({ width: 64, height: 64, frames: frames.map((f) => ({ ...f, alpha: null })) }))!;
    expect(file.tracks[0].alphaMode).toBe(false);
    expect(file.frames.every((f) => f.alpha === null)).toBe(true);
  });

  it('refuses what is cut short or is not a WebM', () => {
    const whole = writeWebm({ width: 64, height: 64, frames });
    expect(readWebm(whole.subarray(0, whole.length - 5))).toBeNull();
    expect(readWebm(new Uint8Array(200))).toBeNull();
    expect(readWebm(fixture('sprite.gif'))).toBeNull();
  });

  it('starts a new cluster for long videos and keeps the times right', () => {
    const long = Array.from({ length: 4 }, (_, i) => ({ timeMs: i * 9000, durationMs: 9000, key: true, data: Uint8Array.of(i), alpha: null }));
    const file = readWebm(writeWebm({ width: 2, height: 2, frames: long }))!;
    expect(file.frames.map((f) => f.timeMs)).toEqual([0, 9000, 18000, 27000]);
  });
});

describe('a real video sticker', () => {
  // Made by the encoder in headless Chromium (VP9 + alpha), then decoded by ffmpeg's libvpx to check the alpha is real.
  const bytes = fixture('alpha-sticker.webm');

  it('is read for what it is', () => {
    expect(probe(bytes)).toMatchObject({ format: 'webm', width: 512, height: 512, frames: 60, animated: true, hasAlpha: true, codec: 'V_VP9', audio: false });
  });

  it('passes Telegram’s video sticker rules', () => {
    const report = validate(bytes, spec('telegram'), 'sticker.webm', true);
    expect(report.level).toBe('pass');
    expect(report.facts!.durationMs).toBeLessThanOrEqual(3000);
  });

  it('misses the rules when it is too big, too long or has sound', () => {
    const tooLong = writeWebm({ width: 512, height: 512, frames: Array.from({ length: 4 }, (_, i) => ({ timeMs: i * 1000, durationMs: 1000, key: i === 0, data: Uint8Array.of(i), alpha: null })) });
    const report = validate(tooLong, spec('telegram'));
    expect(report.checks.find((c) => c.id === 'duration')?.level).toBe('fail');
    expect(validate(bytes, { ...spec('telegram'), maxBytes: 1000 }).checks.find((c) => c.id === 'size')?.level).toBe('fail');
    // A GIF is not accepted by the Telegram video rules.
    expect(validate(fixture('sprite.gif'), spec('telegram')).checks.find((c) => c.id === 'format')?.level).toBe('fail');
  });

  const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  it.skipIf(!ffmpeg)('really carries see-through pixels when decoded by libvpx', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-'));
    try {
      writeFileSync(join(dir, 'a.webm'), bytes);
      const out = spawnSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', join(dir, 'a.webm'), '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
      expect(out.status).toBe(0);
      const rgba = out.stdout;
      let clear = 0;
      let solid = 0;
      for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i] === 0) clear++;
        else if (rgba[i] === 255) solid++;
      }
      expect(rgba.length).toBe(512 * 512 * 4);
      expect(clear).toBeGreaterThan(100_000);
      expect(solid).toBeGreaterThan(5_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('video pixels', () => {
  it('turns colours into BT.709 planes and alpha into brightness', () => {
    const rgba = new Uint8ClampedArray(2 * 2 * 4);
    for (let i = 0; i < 4; i++) rgba.set([255, 255, 255, 128], i * 4);
    const yuv = rgbaToI420(rgba, 2, 2);
    expect(Array.from(yuv.subarray(0, 4))).toEqual([235, 235, 235, 235]);
    expect(Array.from(yuv.subarray(4))).toEqual([128, 128]);
    expect(Array.from(alphaToI420(rgba, 2, 2).subarray(0, 4))).toEqual([128, 128, 128, 128]);
  });

  it('gives see-through pixels the colour next to them so edges do not darken', () => {
    const rgba = new Uint8ClampedArray(3 * 1 * 4);
    rgba.set([200, 40, 40, 255], 0);
    const out = bleed(rgba, 3, 1);
    expect(Array.from(out.subarray(4, 7))).toEqual([200, 40, 40]);
    expect(out[7]).toBe(0);
  });

  it('sizes the video with the long side exactly 512 and even sides', () => {
    expect(videoSize(400, 300, 512)).toEqual([512, 384]);
    expect(videoSize(301, 513, 512)).toEqual([300, 512]);
    expect(videoSize(64, 64, 512)).toEqual([512, 512]);
  });

  it('is only offered where a platform takes video', () => {
    expect(videoTarget(spec('telegram'), 200, 100)).toMatchObject({ webm: true, maxSide: 512, maxBytes: 256_000, maxDurationMs: 3000, maxFps: 30 });
    expect(videoTarget(spec('signal'), 200, 100)).toBeNull();
  });
});

describe('Lottie files', () => {
  it('reads plain JSON, a .tgs and a .lottie pack', () => {
    const json = lottie();
    expect(readLottie(text(json)).kind).toBe('json');
    expect(readLottie(gzipSync(text(json))).kind).toBe('tgs');
    const pack = zipSync({ 'manifest.json': text({ version: '1' }), 'animations/a.json': text(json) });
    const { kind, json: inner } = readLottie(pack);
    expect(kind).toBe('dotlottie');
    expect(inspectLottie(inner)).toMatchObject({ width: 512, frames: 120, fps: 60, durationMs: 2000, layers: 1 });
  });

  it('knows a Lottie by its first bytes', () => {
    expect(looksLikeLottie(text(lottie()))).toBe(true);
    expect(looksLikeLottie(gzipSync(text(lottie())))).toBe(true);
    expect(looksLikeLottie(fixture('sprite.gif'))).toBe(false);
  });

  it('refuses what is not one, and says why', () => {
    expect(() => readLottie(new TextEncoder().encode('not json at all'))).toThrow(LottieError);
    expect(() => inspectLottie({ layers: [] })).toThrow(/missing size/);
    expect(() => inspectLottie(lottie({ op: 0 }))).toThrow(/no length/);
    expect(() => inspectLottie(lottie({ w: 100000 }))).toThrow(/canvas/);
    expect(() => inspectLottie(lottie({ op: 100000 }))).toThrow(/Too many frames/);
  });

  it('stops a compressed bomb before it fills memory', () => {
    const bomb = gzipSync(new Uint8Array(LIMITS.jsonBytes * 3).fill(0x20));
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => readLottie(bomb)).toThrow(/Too big once unpacked/);
  });

  it('stops deep nesting and too many layers', () => {
    let deep: unknown = 1;
    for (let i = 0; i < LIMITS.depth + 5; i++) deep = { a: deep };
    expect(() => readLottie(text(deep))).toThrow(/too deeply/);
    const layer = lottie().layers[0];
    expect(() => inspectLottie(lottie({ layers: Array.from({ length: LIMITS.layers + 1 }, () => layer) }))).toThrow(/Too many layers/);
  });

  it('strips expressions and outside pictures before anything is drawn', () => {
    const risky = lottie({ assets: [{ id: 'img', w: 1, h: 1, u: 'https://evil.example/', p: 'x.png' }, { id: 'ok', w: 1, h: 1, u: '', p: 'data:image/png;base64,AAAA' }] });
    risky.layers[0].ks.o = { a: 0, k: 100, x: 'while(true){}' } as never;
    const clean = sanitizeLottie(risky);
    expect(clean.layers[0].ks.o.x).toBeUndefined();
    expect(clean.assets[0]).toMatchObject({ p: '', u: '' });
    expect(clean.assets[1].p).toMatch(/^data:image/);
    // The original is untouched.
    expect(risky.layers[0].ks.o.x).toBe('while(true){}');
  });
});

describe('Telegram .tgs', () => {
  it('lists the features Telegram can’t play', () => {
    expect(unsupportedFeatures(lottie())).toEqual([]);
    const bad = lottie();
    const layer = bad.layers[0] as Record<string, unknown>;
    layer.hasMask = true;
    layer.ef = [{ ty: 5 }];
    layer.tm = { a: 0, k: 0 };
    layer.ddd = 1;
    (layer.shapes as { it: unknown[] }[])[0].it.push({ ty: 'mm' }, { ty: 'rp' }, { ty: 'gs' }, { ty: 'sr', sy: 1 });
    bad.layers.push({ ty: 5, ind: 2, ip: 0, op: 10, ks: {} } as never, { ty: 2, ind: 3 } as never, { ty: 1, ind: 4 } as never);
    expect(unsupportedFeatures(bad).sort()).toEqual(['3D layers', 'Gradient strokes', 'Images', 'Layer effects', 'Masks', 'Merge paths', 'Repeaters', 'Solids', 'Star shapes', 'Text', 'Time remapping'].sort());
    // A polygon is fine; only the star is not.
    const polygon = lottie();
    (polygon.layers[0].shapes as { it: unknown[] }[])[0].it.push({ ty: 'sr', sy: 2 });
    expect(unsupportedFeatures(polygon)).toEqual([]);
    const expr = lottie();
    expr.layers[0].ks.o = { a: 0, k: 1, x: 'wiggle(1,2)' } as never;
    expect(unsupportedFeatures(expr)).toEqual(['Expressions']);
  });

  it('writes a .tgs that the checker accepts (gzip, no name, 512 square, under 64 KB)', () => {
    const made = makeTgs(lottie());
    expect(made.problems).toEqual([]);
    const bytes = made.bytes!;
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    // gzip -n: no name flag and no date.
    expect(bytes[3] & 0x08).toBe(0);
    expect(Array.from(bytes.subarray(4, 8))).toEqual([0, 0, 0, 0]);
    expect(bytes.length).toBeLessThan(64_000);
    const report = validate(bytes, spec('telegram-tgs'), 'x.tgs', true);
    expect(report.level).toBe('pass');
    expect(probe(bytes)).toMatchObject({ format: 'tgs', width: 512, height: 512, frames: 120, durationMs: 2000 });
    expect(readTgs(bytes)!.features).toEqual([]);
    expect(readLottie(bytes).json.tgs).toBe(1);
  });

  it('fits another canvas onto 512 × 512 and cuts the end off past 3 seconds', () => {
    const wide = lottie({ w: 800, h: 400, fr: 30, op: 150 });
    const made = makeTgs(wide);
    expect(made.changes.join(' ')).toMatch(/512 × 512/);
    expect(made.changes.join(' ')).toMatch(/3 seconds/);
    const { json } = readLottie(made.bytes!);
    expect(json).toMatchObject({ w: 512, h: 512, op: 90 });
    const top = json.layers.find((l: { ty: number }) => l.ty === 3);
    expect(top.ks.s.k[0]).toBeCloseTo(64, 1);
    expect(top.ks.p.k[1]).toBeCloseTo(128, 1);
    expect(json.layers.filter((l: { parent?: number }) => l.parent === top.ind)).toHaveLength(1);
  });

  it('only writes a .tgs when it validates, and says what is in the way', () => {
    const masked = lottie();
    (masked.layers[0] as Record<string, unknown>).masksProperties = [{ mode: 'a' }];
    const made = makeTgs(masked);
    expect(made.bytes).toBeNull();
    expect(made.problems[0]).toMatch(/Masks/);
    // Too many numbers for 64 KB.
    const heavy = lottie();
    (heavy.layers[0].shapes as { it: unknown[] }[])[0].it.push({ ty: 'sh', ks: { a: 0, k: { c: true, v: Array.from({ length: 12000 }, () => [Math.round(random() * 100000) / 1000, Math.round(random() * 100000) / 1000]), i: [], o: [] } } });
    const big = makeTgs(heavy);
    expect(big.bytes).toBeNull();
    expect(big.problems.join(' ')).toMatch(/64 KB/);
  });

  it('flags a .tgs file that uses what Telegram can’t play', () => {
    const bad = lottie();
    bad.layers.push({ ty: 5, ind: 2, ip: 0, op: 10 } as never);
    const bytes = gzipSync(text({ ...bad, tgs: 1 }), { level: 9, mtime: 0 });
    const report = validate(bytes, spec('telegram-tgs'));
    expect(report.level).toBe('fail');
    expect(report.checks.find((c) => c.id === 'features')?.found).toMatch(/Text/);
  });

  it('warns when it is not 60 frames a second', () => {
    const slow = makeTgs(lottie({ fr: 30, op: 60 }));
    expect(slow.bytes).not.toBeNull();
    const report = validate(slow.bytes!, spec('telegram-tgs'));
    expect(report.level).toBe('warn');
  });
});

describe('Export for Telegram', () => {
  const never = () => Promise.reject(new Error('unused'));

  it('gives a Lottie sticker a vector .tgs without any video', async () => {
    const out = await makeFor({ name: 'dot', bytes: fixture('sprite.gif'), animated: true, lottie: text(lottie()) }, platformById('telegram')!, never);
    expect(out.level).toBe('pass');
    expect(out.ext).toBe('tgs');
    expect(out.info).toMatch(/Vector/);
  });

  it('says plainly why a video can’t be made here, and never pretends', async () => {
    // Node has no video encoder, as an old browser wouldn't.
    const out = await makeFor({ name: 'dot', bytes: fixture('sprite.gif'), animated: true }, platformById('telegram')!, never);
    expect(out).toMatchObject({ level: 'skip', bytes: null });
    expect(out.note).toMatch(/can’t make video stickers/);
    expect(whyNot(platformById('telegram')!, false)).toBeNull();
  });

  it('falls back to video, with the reason, when the animation can’t be a .tgs', async () => {
    const masked = lottie();
    (masked.layers[0] as Record<string, unknown>).hasMask = true;
    const out = await makeFor({ name: 'dot', bytes: fixture('sprite.gif'), animated: true, lottie: text(masked) }, platformById('telegram')!, never);
    // No encoder in node, so it stops there, but the .tgs reason is not lost on the way.
    expect(out.level).toBe('skip');
    expect(out.note).toMatch(/Masks/);
  });
});
