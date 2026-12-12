import { describe, expect, test } from 'vitest';
import { NO_ZOOM, cropZoom, zoomStyle } from '../src/cropZoom';

const view = { w: 360, h: 240 };
const room = { w: 360, h: 400 };

describe('crop zoom', () => {
  test('the whole picture does not zoom', () => {
    expect(cropZoom({ x: 0, y: 0, w: 1, h: 1 }, view, room)).toEqual(NO_ZOOM);
    expect(zoomStyle(NO_ZOOM)).toBeUndefined();
  });

  test('a smaller crop zooms in and is centred in the stage', () => {
    const zoom = cropZoom({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, view, room);
    expect(zoom.scale).toBeGreaterThan(1.2);
    // The crop is in the middle of the picture, so nothing needs to slide.
    expect(zoom.tx).toBeCloseTo(0);
    expect(zoom.ty).toBeCloseTo(0);
    // The kept part, with its margin, still fits the stage.
    expect(0.5 * view.w * zoom.scale).toBeLessThanOrEqual(room.w);
    expect(0.5 * view.h * zoom.scale).toBeLessThanOrEqual(room.h);
  });

  test('a crop in the corner slides it to the middle', () => {
    const zoom = cropZoom({ x: 0, y: 0, w: 0.4, h: 0.4 }, view, room);
    expect(zoom.tx).toBeCloseTo(0.3 * view.w);
    expect(zoom.ty).toBeCloseTo(0.3 * view.h);
  });

  test('a tiny crop stops at a sensible zoom, and nothing is measured yet means no zoom', () => {
    expect(cropZoom({ x: 0.5, y: 0.5, w: 0.001, h: 0.001 }, view, room).scale).toBeLessThanOrEqual(8);
    expect(cropZoom({ x: 0, y: 0, w: 0.2, h: 0.2 }, { w: 0, h: 0 }, room)).toEqual(NO_ZOOM);
  });
});
