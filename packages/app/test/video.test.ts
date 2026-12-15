import { describe, expect, test } from 'vitest';
import { NEUTRAL_VIDEO, endOf, isNeutralVideo, normaliseVideoEdit, videoOutputSize } from '../src/video/edit';

describe('video edits', () => {
  test('the neutral edit is neutral, and any change is not', () => {
    expect(isNeutralVideo(NEUTRAL_VIDEO)).toBe(true);
    expect(isNeutralVideo({ ...NEUTRAL_VIDEO, from: 0.5 })).toBe(false);
    expect(isNeutralVideo({ ...NEUTRAL_VIDEO, sound: { ...NEUTRAL_VIDEO.sound, volume: 0.5 } })).toBe(false);
    expect(isNeutralVideo({ ...NEUTRAL_VIDEO, sound: { ...NEUTRAL_VIDEO.sound, mode: 'mute' } })).toBe(false);
    expect(isNeutralVideo({ ...NEUTRAL_VIDEO, quality: 'small' })).toBe(false);
  });

  test('stored edits are checked and filled in', () => {
    expect(normaliseVideoEdit(undefined)).toEqual(NEUTRAL_VIDEO);
    const odd = normaliseVideoEdit({ from: -4, to: 'x', maxSide: 3, quality: 'ultra', format: 'webm', sound: { mode: 'mute', volume: 99, addedVolume: -1 } });
    expect(odd).toMatchObject({ from: 0, to: null, maxSide: null, quality: 'keep', format: 'webm', sound: { mode: 'mute', volume: 2, addedVolume: 0 } });
  });

  test('a sound that was added is not remembered, since it is not stored', () => {
    expect(normaliseVideoEdit({ sound: { mode: 'replace' } }).sound.mode).toBe('keep');
    expect(normaliseVideoEdit({ sound: { mode: 'mix' } }).sound.mode).toBe('keep');
    const hash = 'a'.repeat(64);
    expect(normaliseVideoEdit({ sound: { mode: 'replace', addedHash: hash, addedName: 'x.mp3' } }).sound).toMatchObject({ mode: 'replace', addedHash: hash, addedName: 'x.mp3' });
    expect(normaliseVideoEdit({ sound: { mode: 'replace', addedHash: 'nope' } }).sound.mode).toBe('keep');
  });

  test('the end is the video end unless set, and never past it', () => {
    expect(endOf(NEUTRAL_VIDEO, 6)).toBe(6);
    expect(endOf({ ...NEUTRAL_VIDEO, to: 2 }, 6)).toBe(2);
    expect(endOf({ ...NEUTRAL_VIDEO, to: 9 }, 6)).toBe(6);
  });

  test('output sizes keep the shape, never enlarge, and are even', () => {
    expect(videoOutputSize(1920, 1080, 512)).toEqual([512, 288]);
    expect(videoOutputSize(300, 200, 512)).toEqual([300, 200]);
    expect(videoOutputSize(301, 199, null)).toEqual([302, 200]);
    expect(videoOutputSize(1000, 1000, 256)).toEqual([256, 256]);
  });
});
