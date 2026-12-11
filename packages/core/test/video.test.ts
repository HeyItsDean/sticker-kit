import { describe, expect, test } from 'vitest';
import { inspectMedia } from '../src/media';
import { inspectVideo } from '../src/video';
import { whyUnsafe, MAX_VIDEO_MS } from '../src/safety';
import { stripMetadata } from '../src/strip';
import { fixture } from './helpers';

describe('inspectVideo', () => {
  test.each([
    ['sound.mp4', 'video/mp4', 'mp4', true],
    ['silent.mp4', 'video/mp4', 'mp4', false],
    ['sound.webm', 'video/webm', 'webm', true],
    ['silent.webm', 'video/webm', 'webm', false],
  ])('reads %s', (name, mime, ext, hasAudio) => {
    const info = inspectVideo(fixture(name));
    expect(info).toMatchObject({ mime, ext, width: 96, height: 64, hasAudio });
    expect(info!.durationMs).toBeGreaterThan(900);
    expect(info!.durationMs).toBeLessThan(1200);
  });

  test('inspectMedia calls a video moving and carries the sound flag', () => {
    expect(inspectMedia(fixture('sound.mp4'))).toMatchObject({ mime: 'video/mp4', animated: true, hasAudio: true, width: 96, height: 64 });
    expect(inspectMedia(fixture('silent.webm'))).toMatchObject({ mime: 'video/webm', animated: true, hasAudio: false });
  });

  test('rejects truncated and unrelated bytes', () => {
    const mp4 = fixture('sound.mp4');
    expect(inspectVideo(mp4.subarray(0, 40))).toBeNull();
    expect(inspectVideo(new TextEncoder().encode('ftyp not really a video, just text that is long enough'))).toBeNull();
    expect(inspectVideo(fixture('anim.gif'))).toBeNull();
    // Garbage after a valid start must not throw.
    const broken = fixture('sound.webm').slice();
    broken.fill(0xff, 40, 200);
    expect(() => inspectVideo(broken)).not.toThrow();
  });

  test('videos pass the safety check unless they run for minutes, and are kept as they are', () => {
    const info = inspectMedia(fixture('sound.mp4'))!;
    expect(whyUnsafe(fixture('sound.mp4'), info)).toBeNull();
    expect(whyUnsafe(fixture('sound.mp4'), { ...info, durationMs: MAX_VIDEO_MS + 1 })).toBe('Longer than 60 seconds');
    const bytes = fixture('sound.mp4');
    expect(stripMetadata(bytes, info)).toBe(bytes);
  });
});
