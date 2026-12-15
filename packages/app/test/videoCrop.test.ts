import { describe, expect, it } from 'vitest';
import { NEUTRAL_VIDEO, cropPixels, isNeutralVideo, normaliseVideoEdit, videoOutputSize } from '../src/video/edit';

describe('video crop', () => {
  it('is neutral until the crop changes', () => {
    expect(isNeutralVideo(NEUTRAL_VIDEO)).toBe(true);
    expect(isNeutralVideo({ ...NEUTRAL_VIDEO, crop: { x: 0.1, y: 0, w: 0.5, h: 1 } })).toBe(false);
  });
  it('reads older edits without a crop as the whole picture', () => {
    expect(normaliseVideoEdit({ from: 1, to: 3 }).crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
  it('keeps a stored crop inside the picture', () => {
    const { crop } = normaliseVideoEdit({ crop: { x: 0.8, y: 0.5, w: 0.9, h: 0.9 } });
    expect(crop.x + crop.w).toBeLessThanOrEqual(1);
    expect(crop.y + crop.h).toBeLessThanOrEqual(1);
  });
  it('turns the crop into even pixels inside the picture', () => {
    const px = cropPixels({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 641, 481);
    for (const n of [px.left, px.top, px.width, px.height]) expect(n % 2).toBe(0);
    expect(px.left + px.width).toBeLessThanOrEqual(641);
    expect(px.top + px.height).toBeLessThanOrEqual(481);
    expect(videoOutputSize(px.width, px.height, 256)[0]).toBeLessThanOrEqual(256);
  });
});
