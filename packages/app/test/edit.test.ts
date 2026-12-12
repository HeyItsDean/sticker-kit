import { describe, expect, test } from 'vitest';
import {
  FULL,
  NEUTRAL_EDIT,
  contrastOf,
  dragCorner,
  editedName,
  fitSize,
  isNeutral,
  largestRect,
  moveRect,
  panRect,
  turnEdit,
  outlinePadding,
  turnedSize,
} from '../src/edit';

const inside = (r: { x: number; y: number; w: number; h: number }) => {
  expect(r.x).toBeGreaterThanOrEqual(-1e-9);
  expect(r.y).toBeGreaterThanOrEqual(-1e-9);
  expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
  expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
};

describe('isNeutral', () => {
  test('an untouched edit changes nothing', () => expect(isNeutral(NEUTRAL_EDIT)).toBe(true));
  test.each([
    ['a turn', { turns: 1 as const }],
    ['a flip', { flipH: true }],
    ['a crop', { crop: { x: 0.1, y: 0, w: 0.9, h: 1 } }],
    ['an outline', { outline: 0.04 }],
    ['text', { text: { ...NEUTRAL_EDIT.text, value: 'hi' } }],
    ['a size limit', { maxSide: 512 }],
  ])('%s counts as a change', (_, change) => expect(isNeutral({ ...NEUTRAL_EDIT, ...change })).toBe(false));
  test('blank text is not a change', () =>
    expect(isNeutral({ ...NEUTRAL_EDIT, text: { ...NEUTRAL_EDIT.text, value: '  ' } })).toBe(true));
});

describe('sizes', () => {
  test('a quarter turn swaps width and height', () => {
    expect(turnedSize(300, 200, 1)).toEqual([200, 300]);
    expect(turnedSize(300, 200, 2)).toEqual([300, 200]);
    expect(turnedSize(300, 200, 3)).toEqual([200, 300]);
  });
  test('the size limit shrinks the longest side and never enlarges', () => {
    expect(fitSize(1000, 500, 512)).toEqual([512, 256]);
    expect(fitSize(300, 200, 512)).toEqual([300, 200]);
    expect(fitSize(1000, 500, null)).toEqual([1000, 500]);
    expect(fitSize(5000, 1, 256)).toEqual([256, 1]);
  });
  test('outline padding follows the shorter side and is zero when off', () => {
    expect(outlinePadding(400, 200, 0)).toBe(0);
    expect(outlinePadding(400, 200, 0.04)).toBe(8);
    expect(outlinePadding(20, 20, 0.02)).toBe(2);
  });
});

describe('largestRect', () => {
  test('free is the whole picture', () => expect(largestRect(null, 400, 300)).toEqual(FULL));
  test('square in a wide picture is full height and centred', () => {
    const r = largestRect(1, 400, 200);
    expect(r.h).toBe(1);
    expect(r.w).toBeCloseTo(0.5);
    expect(r.x).toBeCloseTo(0.25);
  });
  test('wide shape in a tall picture is full width', () => {
    const r = largestRect(16 / 9, 300, 600);
    expect(r.w).toBe(1);
    expect((r.w * 300) / (r.h * 600)).toBeCloseTo(16 / 9);
    inside(r);
  });
});

describe('moveRect', () => {
  test('slides and stops at the edges', () => {
    const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    expect(moveRect(r, 0.1, -0.5)).toEqual({ x: 0.30000000000000004, y: 0, w: 0.5, h: 0.5 });
    expect(moveRect(r, 1, 1)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });
});

describe('dragCorner', () => {
  const rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  test('free: the corner follows the finger and the opposite one stays', () => {
    const r = dragCorner(rect, 'se', { x: 0.9, y: 0.6 }, 100, 100, null);
    expect(r).toEqual({ x: 0.25, y: 0.25, w: 0.65, h: 0.35 });
  });
  test('free: dragging a top-left corner past the edge stops at the edge', () => {
    const r = dragCorner(rect, 'nw', { x: -0.4, y: -0.4 }, 100, 100, null);
    expect(r).toEqual({ x: 0, y: 0, w: 0.75, h: 0.75 });
  });
  test('free: crossing over the anchor does not flip or vanish', () => {
    const r = dragCorner(rect, 'se', { x: 0.25, y: 0.25 }, 100, 100, null);
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
    inside(r);
  });
  test('locked: keeps the shape in pixels, whatever the picture is', () => {
    const r = dragCorner({ x: 0.1, y: 0.1, w: 0.4, h: 0.8 }, 'se', { x: 0.7, y: 0.5 }, 400, 200, 1);
    expect((r.w * 400) / (r.h * 200)).toBeCloseTo(1);
    inside(r);
  });
  test('locked: never leaves the picture however far it is dragged', () => {
    for (const corner of ['nw', 'ne', 'sw', 'se'] as const) {
      for (const ratio of [1, 4 / 3, 3 / 4, 16 / 9]) {
        const r = dragCorner(largestRect(ratio, 300, 500), corner, { x: 5, y: -5 }, 300, 500, ratio);
        inside(r);
        expect((r.w * 300) / (r.h * 500)).toBeCloseTo(ratio, 5);
      }
    }
  });
});

describe('names and colours', () => {
  test('edited copies are named once', () => {
    expect(editedName('Cat')).toBe('Cat edited');
    expect(editedName('Cat edited')).toBe('Cat edited');
  });
  test('text outline contrasts with the text', () => {
    expect(contrastOf('#ffffff')).toBe('#000000');
    expect(contrastOf('#111111')).toBe('#ffffff');
    expect(contrastOf('#ffd400')).toBe('#000000');
  });
});

describe('turning keeps the crop', () => {
  const crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  const base = { turns: 0 as const, flipH: false, flipV: false, crop };

  test('four turns right come back to where they began', () => {
    let e: typeof base = base;
    for (let i = 0; i < 4; i++) e = turnEdit(e, 'right');
    expect(e.turns).toBe(0);
    expect(e.crop.x).toBeCloseTo(crop.x);
    expect(e.crop.y).toBeCloseTo(crop.y);
    expect(e.crop.w).toBeCloseTo(crop.w);
    expect(e.crop.h).toBeCloseTo(crop.h);
  });

  test('turning left undoes turning right', () => {
    const back = turnEdit(turnEdit(base, 'right'), 'left');
    expect(back.turns).toBe(0);
    expect(back.crop.x).toBeCloseTo(crop.x);
    expect(back.crop.y).toBeCloseTo(crop.y);
  });

  test('swaps the crop sides and keeps it inside the picture', () => {
    const r = turnEdit(base, 'right').crop;
    expect(r.w).toBeCloseTo(0.3);
    expect(r.h).toBeCloseTo(0.5);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y + r.h).toBeLessThanOrEqual(1.000001);
  });

  test('flips mirror the crop with the picture, whichever way the picture is turned', () => {
    const across = turnEdit(base, 'flipH');
    expect(across.flipH).toBe(true);
    expect(across.crop.x).toBeCloseTo(0.4);
    const sideways = turnEdit({ ...base, turns: 1 }, 'flipH');
    expect(sideways.flipV).toBe(true);
    expect(sideways.flipH).toBe(false);
    const down = turnEdit({ ...base, turns: 1 }, 'flipV');
    expect(down.flipH).toBe(true);
  });

  test('shows the same part of the picture after turning (pixel check)', () => {
    // Crop the right edge, turn right: the part kept is the bottom edge of the turned picture.
    const edge = { ...base, crop: { x: 0.75, y: 0, w: 0.25, h: 1 } };
    const r = turnEdit(edge, 'right').crop;
    expect(r.y).toBeCloseTo(0.75);
    expect(r.h).toBeCloseTo(0.25);
    expect(r.w).toBeCloseTo(1);
  });
});

describe('panRect', () => {
  const r = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  test('zoomed in, the picture slides with the finger so the crop moves the other way', () => {
    const moved = panRect(r, 100, 0, 400, 400, true);
    expect(moved.x).toBeCloseTo(0);
    expect(moved.y).toBeCloseTo(0.25);
  });
  test('not zoomed, the crop follows the finger', () => {
    expect(panRect(r, 40, -40, 400, 400, false)).toMatchObject({ x: 0.35, y: 0.15 });
  });
  test('stays inside the picture', () => {
    expect(panRect(r, -9999, 9999, 400, 400, false)).toMatchObject({ x: 0, y: 0.5 });
  });
  test('does nothing before the picture has a size', () => {
    expect(panRect(r, 50, 50, 0, 0, true)).toBe(r);
  });
});
