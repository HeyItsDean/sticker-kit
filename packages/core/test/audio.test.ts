import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { inspectMedia } from '../src/media';
import { inspectSound, stripWav } from '../src/audio';
import { inspectVideo } from '../src/video';
import { whyUnsafe, MAX_SOUND_MS } from '../src/safety';
import { stripMetadata } from '../src/strip';
import { categoryOf } from '../src/category';
import { Library } from '../src/library';
import { fixture } from './helpers';

describe('soundbite files', () => {
  test.each([
    ['tone.m4a', 'audio/mp4', 'm4a'],
    ['tone.weba', 'audio/webm', 'weba'],
    ['tone.wav', 'audio/wav', 'wav'],
  ])('reads %s', (name, mime, ext) => {
    const info = inspectSound(fixture(name));
    expect(info).toMatchObject({ mime, ext });
    expect(info!.durationMs).toBeGreaterThan(900);
    expect(info!.durationMs).toBeLessThan(1200);
    expect(inspectMedia(fixture(name))).toMatchObject({ mime, ext, width: 0, height: 0, animated: false, hasAudio: true });
    expect(categoryOf({ ...inspectMedia(fixture(name))!, text: undefined })).toBe('soundbites');
  });

  test('a video is not a soundbite, and a soundbite is not a video', () => {
    expect(inspectSound(fixture('sound.mp4'))).toBeNull();
    expect(inspectSound(fixture('sound.webm'))).toBeNull();
    expect(inspectVideo(fixture('tone.m4a'))).toBeNull();
    expect(inspectMedia(fixture('sound.mp4'))!.mime).toBe('video/mp4');
  });

  test('rejects truncated and unrelated bytes', () => {
    expect(inspectSound(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(inspectSound(fixture('still.png'))).toBeNull();
    expect(inspectSound(fixture('tone.wav').slice(0, 30))).toBeNull();
  });

  test('a very long soundbite is refused', () => {
    const info = { ...inspectMedia(fixture('tone.m4a'))!, durationMs: MAX_SOUND_MS + 1 };
    expect(whyUnsafe(fixture('tone.m4a'), info)).toBe('Longer than 5 minutes');
    expect(whyUnsafe(fixture('tone.m4a'), inspectMedia(fixture('tone.m4a'))!)).toBeNull();
  });

  test('stripping a WAV keeps only the sound', () => {
    const wav = fixture('tone.wav');
    // A wav with a title chunk added.
    const list = new TextEncoder().encode('LIST\u0006\0\0\0INFOab');
    const dirty = new Uint8Array(wav.length + list.length);
    dirty.set(wav.subarray(0, 36));
    dirty.set(list, 36);
    dirty.set(wav.subarray(36), 36 + list.length);
    new DataView(dirty.buffer).setUint32(4, dirty.length - 8, true);
    expect(inspectSound(dirty)).toMatchObject({ mime: 'audio/wav' });
    const clean = stripWav(dirty);
    expect(new TextDecoder().decode(clean)).not.toContain('LIST');
    expect(clean.length).toBeLessThanOrEqual(wav.length);
    expect(clean.length).toBeLessThan(dirty.length);
    expect(inspectSound(clean)!.durationMs).toBe(inspectSound(wav)!.durationMs);
    expect(stripMetadata(dirty, { mime: 'audio/wav' }).length).toBe(clean.length);
  });
});

describe('soundbites in a library', () => {
  test('are filed under Soundbites, searched and kept in their own default collection', async () => {
    const lib = new Library({ name: `sound-${Math.random()}` });
    const report = await lib.add([{ name: 'Airhorn.m4a', bytes: fixture('tone.m4a') }]);
    expect(report.added).toHaveLength(1);
    expect(report.skipped).toEqual([]);
    const [item] = await lib.list({ view: { type: 'soundbites' } });
    expect(item).toMatchObject({ name: 'Airhorn', mime: 'audio/mp4', hasAudio: true, animated: false });
    expect(await lib.list({ view: { type: 'stickers' } })).toHaveLength(0);
    expect(await lib.list({ view: { type: 'gifs' } })).toHaveLength(0);
    expect(await lib.list({ text: 'soundbite' })).toHaveLength(1);
    const homes = await lib.collections();
    expect(homes.map((c) => [c.name, c.kind])).toContainEqual(['My soundbites', 'soundbites']);
  });
});
