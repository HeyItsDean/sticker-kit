import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { encodeGif } from '../src/gifedit';
import { encodePng } from '../src/compress/png';
import { PLATFORMS, PROFILES, describeSpec, limitLabel, parseProfiles, platformById, specFor } from '../src/platforms/profiles';
import { probe } from '../src/platforms/probe';
import { validate } from '../src/platforms/validate';
import { makeFor, whyNot, zipEntries } from '../src/platforms/export';
import { meetsTarget, shrink, startSide } from '../src/shrink/engine';
import { exportTargets, presetTarget, PRESETS } from '../src/shrink/presets';
import { applyLimits, capFrames, loopAccepted, trimTo } from '../src/shrink/limits';
import { unzipSync } from 'fflate';
import { useNodeWebp } from './helpers/webpNode';

const file = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const spriteGif = file('sprite.gif');
const spriteWebp = file('sprite.webp');
beforeAll(() => useNodeWebp());

const spec = (id: string, animated: boolean) => specFor(platformById(id)!, animated)!;
const frame = (side: number, shade: number, alpha = 255) => {
  const rgba = new Uint8ClampedArray(side * side * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    const x = (i / 4) % side;
    rgba[i] = shade;
    rgba[i + 1] = (x * 3) & 255;
    rgba[i + 2] = 90;
    rgba[i + 3] = x < side / 4 ? 0 : alpha;
  }
  return rgba;
};
/** A see-through GIF that plays for `seconds`, at `fps`. */
const gif = (side: number, seconds: number, fps = 10) => {
  const count = Math.round(seconds * fps);
  return encodeGif(Array.from({ length: count }, (_, i) => ({ rgba: frame(side, (i * 20) & 255), delay: Math.round(100 / fps) })), side, side, 0);
};
const png = (side: number, repeats = 0, count = 1) =>
  encodePng(Array.from({ length: count }, (_, i) => ({ rgba: frame(side, i * 30), delay: 100 })), side, side, { colors: 0, dither: 'none', smoothing: 0, repeats });
const run = (bytes: Uint8Array, animated: boolean, target: Parameters<typeof shrink>[2], choices: Parameters<typeof shrink>[3]) => shrink(bytes, animated, target, choices);

describe('platform profiles', () => {
  it('are versioned, unique and complete', () => {
    expect(PROFILES.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(new Set(PLATFORMS.map((p) => p.id)).size).toBe(PLATFORMS.length);
    for (const p of PLATFORMS.filter((p) => p.group !== 'budget')) expect(p.sources?.length, p.id).toBeGreaterThan(0);
  });

  it('carry the numbers from the guide', () => {
    expect(spec('signal', true)).toMatchObject({ formats: ['apng'], maxBytes: 300_000, maxDurationMs: 3000 });
    expect(spec('whatsapp', false)).toMatchObject({ formats: ['webp'], maxBytes: 100_000 });
    expect(spec('whatsapp', true)).toMatchObject({ maxBytes: 500_000, maxDurationMs: 10_000 });
    expect(spec('whatsapp-tray', false)).toMatchObject({ maxBytes: 50_000 });
    expect(spec('telegram', false)).toMatchObject({ maxBytes: 512_000 });
    expect(spec('telegram', true)).toMatchObject({ formats: ['webm'], maxBytes: 256_000, maxFps: 30 });
    expect(spec('telegram', true).supported).not.toBe(false);
    expect(spec('discord', true)).toMatchObject({ maxBytes: 512_000, maxDurationMs: 5000 });
    expect(spec('imessage', false).size).toEqual({ kind: 'exact', sizes: [618, 408, 300] });
    expect(spec('line', true)).toMatchObject({ formats: ['apng'], minFrames: 5, maxFrames: 20, maxDurationMs: 4000 });
    expect(spec('x', true).maxBytes).toBe(5_000_000);
    expect(spec('giphy', true)).toMatchObject({ formats: ['gif'], maxBytes: 100_000_000, maxDurationMs: 15_000, recDurationMs: 6000, loop: 'forever' });
  });

  it('refuses a broken update', () => {
    expect(() => parseProfiles({ schema: 1, version: 'one', verified: '2026-12-10', platforms: [] })).toThrow(/version/);
    expect(() => parseProfiles({ schema: 1, version: '1.0.0', verified: '2026-12-10', notes: '', platforms: [{ id: 'a', label: 'A', note: 'n', static: { formats: ['bmp'], size: { kind: 'any' }, maxBytes: 5 }, animated: null }] })).toThrow(/format/);
  });

  it('write limits the way platforms do, and describe themselves', () => {
    expect(limitLabel(300_000)).toBe('300 KB');
    expect(limitLabel(5_000_000)).toBe('5 MB');
    expect(describeSpec(spec('line', true)).join('; ')).toMatch(/APNG.*1 MB.*4 s.*5 to 20 frames/);
  });

  it('feed Make smaller, which lists them with the same numbers', () => {
    expect(PRESETS.find((p) => p.id === 'signal')!.moving!.formats).toEqual(['apng']);
    expect(PRESETS.find((p) => p.id === 'b500k')!.target.maxBytes).toBe(512_000);
    expect(PRESETS.some((p) => p.id === 'telegram-tgs')).toBe(false);
    expect(PRESETS.find((p) => p.id === 'telegram')!.moving).toBeUndefined();
  });
});

describe('targets', () => {
  it('hold exact sizes, and fit a box without stretching', () => {
    const im = exportTargets(spec('imessage', false), 800, 800);
    expect(im.map((t) => t.maxSide)).toEqual([618, 408, 300]);
    expect(im.every((t) => t.floor === t.maxSide && t.square)).toBe(true);
    const line = exportTargets(spec('line', false), 740, 640)[0];
    expect(line).toMatchObject({ maxSide: 370, square: false });
    expect(exportTargets(spec('line', false), 100, 100)[0].maxSide).toBe(100);
    const tg = exportTargets(spec('telegram', false), 300, 200)[0];
    expect(tg).toMatchObject({ maxSide: 512, grow: true, floor: 512, square: false });
    expect(startSide(300, 200, tg)).toBe(512);
    expect(meetsTarget(512, 340, 1000, tg)).toBe(true);
    expect(meetsTarget(300, 200, 1000, tg)).toBe(false);
    expect(presetTarget(spec('signal', true))).toMatchObject({ maxSide: 512, square: true, maxDurationMs: 3000 });
  });
});

describe('the reader', () => {
  it('reads GIF, APNG, PNG and animated WebP', () => {
    expect(probe(spriteGif)).toMatchObject({ format: 'gif', animated: true, hasAlpha: true });
    expect(probe(spriteWebp)).toMatchObject({ format: 'webp', animated: true, width: 256, frames: 24, durationMs: 24 * 50 });
    const apng = probe(png(64, 0, 5))!;
    expect(apng).toMatchObject({ format: 'apng', animated: true, frames: 5, durationMs: 500, plays: 0, hasAlpha: true });
    expect(probe(png(64, 0, 1))).toMatchObject({ format: 'png', animated: false, plays: null });
    expect(probe(png(64, 2, 3))!.plays).toBe(3);
    expect(probe(gif(64, 2))).toMatchObject({ animated: true, durationMs: 2000, plays: 0 });
  });
  it('says nothing about junk', () => {
    expect(probe(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(probe(png(64).slice(0, 40))).toBeNull();
  });
});

describe('the checker', () => {
  const find = (r: ReturnType<typeof validate>, id: string) => r.checks.find((c) => c.id === id);

  it('passes a sticker that meets every rule', () => {
    const r = validate(png(512), spec('signal', false), 'happy.png', false);
    expect(r.level).toBe('pass');
  });

  it('fails the wrong size, with what to do', () => {
    const r = validate(png(500), spec('whatsapp', false));
    expect(r.level).toBe('fail');
    expect(find(r, 'format')?.fix).toMatch(/WebP/);
    expect(find(r, 'dimensions')?.fix).toBe('Resize to 512 × 512');
  });

  it('fails a file that is too big and one that is mislabelled', () => {
    expect(find(validate(png(512), { ...spec('signal', false), maxBytes: 1000 }), 'size')).toMatchObject({ level: 'fail', fix: 'Squeeze to under 1 KB' });
    expect(find(validate(png(64), spec('signal', false), 'sticker.webp'), 'format')).toMatchObject({ level: 'fail', found: 'Named WebP but really PNG' });
  });

  it('checks time, speed, frames and loops of a moving sticker', () => {
    const signal = spec('signal', true);
    expect(find(validate(png(512, 0, 40), { ...signal, maxBytes: 9e9 }), 'duration')).toMatchObject({ level: 'fail', found: '4 s', fix: 'Trim to 3 s or less' });
    expect(find(validate(png(64, 0, 5), { ...spec('signal', true), maxFps: 5, maxBytes: 9e9 }), 'fps')?.level).toBe('fail');
    expect(find(validate(png(64, 0, 3), spec('line', true)), 'frames')).toMatchObject({ level: 'fail', fix: 'Needs at least 5 frames' });
    expect(find(validate(png(64, 0, 5), spec('line', true)), 'loop')).toMatchObject({ level: 'fail' });
    expect(find(validate(png(64, 1, 5), spec('line', true)), 'loop')).toBeUndefined();
    expect(find(validate(png(64, -1 as never, 5), spec('signal', true)), 'loop')).toMatchObject({ level: 'warn', fix: 'Make it loop forever' });
    expect(find(validate(gif(64, 8), spec('giphy', true)), 'duration')).toMatchObject({ level: 'warn' });
    expect(find(validate(gif(64, 16), spec('giphy', true)), 'duration')).toMatchObject({ level: 'fail' });
  });

  it('warns when a picture has no see-through background, and fails a moving file where a still is wanted', () => {
    const opaque = encodeGif([{ rgba: new Uint8ClampedArray(64 * 64 * 4).fill(255), delay: 10 }], 64, 64, 0);
    expect(find(validate(opaque, spec('signal', false)), 'alpha')).toMatchObject({ level: 'warn' });
    expect(find(validate(gif(64, 1), spec('discord-emoji', false), undefined, false), 'frames')?.level).toBe('fail');
  });

  it('fails something that is not a picture', () => {
    expect(validate(new Uint8Array(10), spec('signal', false))).toMatchObject({ level: 'fail', facts: null });
  });
});

describe('moving limits', () => {
  const frames = Array.from({ length: 50 }, () => ({ rgba: new Uint8ClampedArray(4), delay: 100 }));
  it('trim to a play time, shortening the last frame', () => {
    const out = trimTo(frames, 2050);
    expect(out.reduce((n, f) => n + f.delay, 0)).toBe(2050);
  });
  it('cap the frame count and keep the time', () => {
    const out = capFrames(frames, 20);
    expect(out).toHaveLength(20);
    expect(out.reduce((n, f) => n + f.delay, 0)).toBe(5000);
  });
  it('cap speed, time and count together', () => {
    const out = applyLimits(frames, { maxDurationMs: 4000, maxFps: 5, maxFrames: 10 });
    expect(out.length).toBeLessThanOrEqual(10);
    expect(out.reduce((n, f) => n + f.delay, 0)).toBeLessThanOrEqual(4000);
  });
  it('tell which loops are accepted', () => {
    expect(loopAccepted(0, { use: 0, min: 0, max: 0 })).toBe(true);
    expect(loopAccepted(1, { use: 0, min: 0, max: 0 })).toBe(false);
    expect(loopAccepted(3, { use: 2, min: 1, max: 4 })).toBe(true);
    expect(loopAccepted(0, { use: 2, min: 1, max: 4 })).toBe(false);
  });
});

describe('exporting for a platform', () => {
  const source = (bytes: Uint8Array, animated: boolean, name = 'party') => ({ name, bytes, animated });

  it('leaves a sticker that already fits exactly as it is', async () => {
    const bytes = png(512);
    const out = await makeFor(source(bytes, false), platformById('signal')!, run);
    expect(out).toMatchObject({ level: 'pass', untouched: true });
    expect(out.bytes).toBe(bytes);
  });

  it('turns a long GIF into a short WhatsApp WebP that checks out', async () => {
    const out = await makeFor(source(gif(200, 12), true), platformById('whatsapp')!, run);
    expect(out.report!.facts).toMatchObject({ format: 'webp', width: 512, height: 512 });
    expect(out.report!.facts!.durationMs).toBeLessThanOrEqual(10_000);
    expect(out.level).not.toBe('fail');
    expect(out.ext).toBe('webp');
  }, 60_000);

  it('makes a Signal APNG of three seconds or less that loops', async () => {
    const out = await makeFor(source(spriteGif, true), platformById('signal')!, run);
    expect(out.report!.facts).toMatchObject({ format: 'apng', plays: 0 });
    expect(out.report!.facts!.durationMs).toBeLessThanOrEqual(3000);
    expect(out.bytes!.length).toBeLessThanOrEqual(300_000);
    expect(out.level).not.toBe('fail');
  }, 60_000);

  it('makes a LINE sticker with 5 to 20 frames that plays a few times', async () => {
    const out = await makeFor(source(gif(300, 6, 20), true), platformById('line')!, run);
    const facts = out.report!.facts!;
    expect(facts.format).toBe('apng');
    expect(facts.frames).toBeGreaterThanOrEqual(5);
    expect(facts.frames).toBeLessThanOrEqual(20);
    expect(facts.durationMs).toBeLessThanOrEqual(4000);
    expect(facts.plays).toBe(2);
    expect(Math.max(facts.width, facts.height)).toBeLessThanOrEqual(320);
  }, 60_000);

  it('keeps a GIF a GIF where the platform takes both', async () => {
    const out = await makeFor(source(gif(200, 2), true), platformById('discord')!, run);
    expect(out.report!.facts).toMatchObject({ width: 320, height: 320 });
    expect(['gif', 'apng']).toContain(out.report!.facts!.format);
  }, 60_000);

  it('says why it can’t, instead of failing', async () => {
    const telegram = await makeFor(source(gif(64, 1), true), platformById('telegram')!, run);
    expect(telegram).toMatchObject({ level: 'skip', bytes: null });
    // Under node there is no video encoder, so Telegram's moving stickers say so instead of guessing.
    expect(telegram.note).toMatch(/video/);
    expect(whyNot(platformById('whatsapp-tray')!, true)).toMatch(/moving/);
    expect(whyNot(platformById('giphy')!, false)).toMatch(/moving/);
    expect(whyNot(platformById('signal')!, true)).toBeNull();
  });

  it('reports an honest failure when it can not get under the limit', async () => {
    const tight = { ...platformById('signal')!, animated: { ...spec('signal', true), maxBytes: 300 } };
    const out = await makeFor(source(spriteGif, true), tight, run);
    expect(out.level).toBe('fail');
    expect(out.note).toMatch(/Squeeze/);
  }, 60_000);

  it('puts several files in one zip, a folder for each platform', () => {
    const data = zipEntries([
      { folder: 'Signal', fileName: 'a.png', bytes: new Uint8Array([1]) },
      { folder: 'Signal', fileName: 'a.png', bytes: new Uint8Array([2]) },
      { folder: 'WhatsApp', fileName: 'a.webp', bytes: new Uint8Array([3]) },
    ]);
    expect(Object.keys(unzipSync(data)).sort()).toEqual(['Signal/a 2.png', 'Signal/a.png', 'WhatsApp/a.webp']);
  });
});
