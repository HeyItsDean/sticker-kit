import { describe, expect, test } from 'vitest';
import { inspectSound } from '@stickerkit/core';
import { NEUTRAL_SOUND, encodeWav, estimateBytes, isNeutralSound, normaliseSoundEdit, peaksOf, processPcm, resultSeconds, type Pcm } from '../src/sound/process';

const rate = 1000;
/** One second of a steady half-volume sound. */
const steady = (seconds = 1, level = 0.5): Pcm => ({ rate, channels: [new Float32Array(seconds * rate).fill(level)] });
const stereo = (): Pcm => ({ rate, channels: [new Float32Array(1000).fill(0.4), new Float32Array(1000).fill(-0.2)] });
const ramp = (): Pcm => ({ rate, channels: [Float32Array.from({ length: 1000 }, (_, i) => i / 1000)] });

describe('processPcm', () => {
  test('trimming keeps the part asked for', () => {
    const out = processPcm(ramp(), { ...NEUTRAL_SOUND, from: 0.25, to: 0.75 });
    expect(out.channels[0].length).toBe(500);
    expect(out.channels[0][250]).toBeCloseTo(0.5, 1);
  });

  test('volume scales, and boosted sound is limited under full scale', () => {
    expect(processPcm(steady(), { ...NEUTRAL_SOUND, volume: 0.5 }).channels[0][500]).toBeCloseTo(0.25);
    const loud = processPcm(steady(1, 0.8), { ...NEUTRAL_SOUND, volume: 3 });
    expect(Math.max(...loud.channels[0])).toBeLessThanOrEqual(1);
    expect(Math.max(...loud.channels[0])).toBeGreaterThan(0.95);
  });

  test('normalising lifts the loudest moment to just under the limit', () => {
    const out = processPcm(steady(1, 0.2), { ...NEUTRAL_SOUND, normalize: true });
    expect(out.channels[0][500]).toBeCloseTo(0.89, 2);
  });

  test('fades go from and to silence', () => {
    const out = processPcm(steady(), { ...NEUTRAL_SOUND, fadeIn: 0.5, fadeOut: 0.5 });
    const c = out.channels[0];
    expect(c[0]).toBe(0);
    expect(c[250]).toBeCloseTo(0.25, 1);
    expect(c[500]).toBeCloseTo(0.5, 1);
    expect(c[c.length - 1]).toBe(0);
  });

  test('every edit starts and ends silent so a cut never clicks', () => {
    const c = processPcm(steady(), NEUTRAL_SOUND).channels[0];
    expect(c[0]).toBe(0);
    expect(c[c.length - 1]).toBe(0);
    expect(c[500]).toBeCloseTo(0.5);
  });

  test('speed changes the length, backwards turns it round', () => {
    expect(processPcm(steady(), { ...NEUTRAL_SOUND, speed: 2 }).channels[0].length).toBe(500);
    expect(processPcm(steady(), { ...NEUTRAL_SOUND, speed: 0.5 }).channels[0].length).toBe(2000);
    const back = processPcm(ramp(), { ...NEUTRAL_SOUND, reverse: true }).channels[0];
    expect(back[500]).toBeCloseTo(0.5, 1);
    expect(back[100]).toBeGreaterThan(back[800]);
  });

  test('one channel mixes the two together', () => {
    const out = processPcm(stereo(), { ...NEUTRAL_SOUND, mono: true });
    expect(out.channels).toHaveLength(1);
    expect(out.channels[0][500]).toBeCloseTo(0.1);
  });

  test('an empty range does not break anything', () => {
    const out = processPcm(steady(), { ...NEUTRAL_SOUND, from: 5, to: 6 });
    expect(out.channels[0].length).toBe(0);
  });
});

describe('edits', () => {
  test('are checked when read back', () => {
    expect(normaliseSoundEdit(undefined)).toEqual(NEUTRAL_SOUND);
    const odd = normaliseSoundEdit({ from: -4, to: 1, volume: 99, speed: 0, format: 'mp3', quality: 'x', reverse: 'yes' });
    expect(odd).toMatchObject({ from: 0, to: 1, volume: 3, speed: 0.5, format: 'm4a', quality: 'balanced', reverse: false });
    expect(isNeutralSound(NEUTRAL_SOUND)).toBe(true);
    expect(isNeutralSound({ ...NEUTRAL_SOUND, reverse: true })).toBe(false);
  });

  test('the length and size can be told before saving', () => {
    expect(resultSeconds({ ...NEUTRAL_SOUND, from: 1, to: 3, speed: 2 }, 10)).toBe(1);
    expect(estimateBytes({ ...NEUTRAL_SOUND, format: 'wav' }, 1, 1, 8000)).toBe(44 + 16000);
    expect(estimateBytes({ ...NEUTRAL_SOUND, quality: 'small' }, 8, 1, 44100)).toBe(40000);
  });
});

describe('peaks and WAV files', () => {
  test('peaks show the shape of the sound', () => {
    const p = peaksOf(ramp(), 4);
    expect(p[0]).toBeLessThan(p[3]);
    expect(p[3]).toBeCloseTo(1, 1);
  });

  test('a WAV written here is a WAV the library reads', () => {
    const wav = encodeWav(steady(2));
    expect(inspectSound(wav)).toMatchObject({ mime: 'audio/wav', ext: 'wav', durationMs: 2000 });
    expect(new DataView(wav.buffer).getInt16(44 + 1000, true)).toBeGreaterThan(16000);
  });
});
