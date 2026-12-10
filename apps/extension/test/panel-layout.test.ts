import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  MIN_DOCK_WIDTH,
  MIN_FLOAT,
  bubbleTop,
  dockWidth,
  fitFloat,
  normalizeLayout,
  resizeFloat,
  snapTarget,
  undockedRect,
} from '../lib/panel-layout';

const view = { width: 1200, height: 800 };

describe('normalizeLayout', () => {
  it('gives the default for nothing or rubbish', () => {
    expect(normalizeLayout(undefined)).toEqual(DEFAULT_LAYOUT);
    expect(normalizeLayout('x')).toEqual(DEFAULT_LAYOUT);
    expect(normalizeLayout({ mode: 'sideways', width: NaN, float: { x: 'a' } })).toEqual(DEFAULT_LAYOUT);
  });
  it('keeps good values and clamps bad ones', () => {
    const out = normalizeLayout({ mode: 'left', minimized: true, width: 50, float: { w: 10, h: 10, x: 5, y: 6 }, bubble: { side: 'left', y: 9 } });
    expect(out.mode).toBe('left');
    expect(out.minimized).toBe(true);
    expect(out.width).toBe(MIN_DOCK_WIDTH);
    expect(out.float).toEqual({ x: 5, y: 6, w: MIN_FLOAT.w, h: MIN_FLOAT.h });
    expect(out.bubble).toEqual({ side: 'left', y: 1 });
  });
});

describe('docking and floating maths', () => {
  it('never lets the dock cover most of a small window', () => {
    expect(dockWidth({ ...DEFAULT_LAYOUT, width: 700 }, { width: 400, height: 700 })).toBe(360);
  });
  it('keeps a floating panel grabbable and inside the window', () => {
    const r = fitFloat({ x: 5000, y: 5000, w: 400, h: 500 }, view);
    expect(r.x).toBeLessThanOrEqual(view.width - 80);
    expect(r.y).toBeLessThanOrEqual(view.height - 48);
    expect(fitFloat({ x: -9000, y: -5, w: 400, h: 500 }, view).x).toBe(80 - 400);
    expect(fitFloat({ x: 0, y: 0, w: 9999, h: 9999 }, view)).toMatchObject({ w: 1200, h: 800 });
  });
  it('resizes from any edge without going below the minimum', () => {
    const start = { x: 100, y: 100, w: 400, h: 500 };
    expect(resizeFloat(start, 'e', 50, 0, view)).toEqual({ ...start, w: 450 });
    expect(resizeFloat(start, 'w', 50, 0, view)).toEqual({ x: 150, y: 100, w: 350, h: 500 });
    expect(resizeFloat(start, 'w', 900, 0, view)).toMatchObject({ x: 100 + 400 - MIN_FLOAT.w, w: MIN_FLOAT.w });
    expect(resizeFloat(start, 'nw', -500, -500, view)).toEqual({ x: 0, y: 0, w: 500, h: 600 });
    expect(resizeFloat(start, 'se', 9999, 9999, view)).toMatchObject({ w: 1100, h: 700 });
  });
  it('snaps to an edge only when the pointer is near it', () => {
    expect(snapTarget(3, view)).toBe('left');
    expect(snapTarget(1195, view)).toBe('right');
    expect(snapTarget(600, view)).toBeNull();
  });
  it('floats a docked panel out from the side it was on', () => {
    expect(undockedRect({ ...DEFAULT_LAYOUT, mode: 'left' }, view).x).toBe(16);
    expect(undockedRect({ ...DEFAULT_LAYOUT, mode: 'right' }, view).x).toBe(1200 - 380 - 16);
  });
  it('keeps the bubble fully on screen', () => {
    expect(bubbleTop({ ...DEFAULT_LAYOUT, bubble: { side: 'right', y: 0 } }, view)).toBe(8);
    expect(bubbleTop({ ...DEFAULT_LAYOUT, bubble: { side: 'right', y: 1 } }, view)).toBe(800 - 52 - 8);
  });
});
