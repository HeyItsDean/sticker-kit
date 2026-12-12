import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BORDER_LOOKS, applyShapeLayer, buildShapeLayer, isWindowed, lookOf, naturalRatio, shapeOutline, normaliseShape, NO_SHAPE, previewPath, rasterise, shapeChoice, shapeDef, shapeGeometry, SHAPES, SHAPE_COLORS, shaper, type ShapeSpec, type Pt } from '../src/shapes';
import { NEUTRAL_EDIT, isNeutral } from '../src/edit';
import { normaliseEdit } from '../src/recipe';
import { NEUTRAL_GIF, isNeutralGif, normaliseGifEdit } from '../src/gifedit';

const spec = (id: string, more: Partial<ShapeSpec> = {}): ShapeSpec => ({ ...NO_SHAPE, ...shapeChoice(id), ...more }) as ShapeSpec;
const sum = (a: Uint8ClampedArray) => a.reduce((n, v) => n + v, 0) / 255;

describe('shape library', () => {
  it('has plenty of shapes in three categories, each with a unique id', () => {
    expect(SHAPES.length).toBeGreaterThanOrEqual(35);
    expect(new Set(SHAPES.map((s) => s.id)).size).toBe(SHAPES.length);
    for (const c of ['cutouts', 'fun', 'stamps', 'frames'] as const) expect(SHAPES.filter((s) => s.category === c).length).toBeGreaterThanOrEqual(7);
  });

  it('every shape makes sensible geometry at any picture shape, size and turn', () => {
    for (const { id } of SHAPES) {
      for (const [w, h] of [[200, 200], [300, 120], [90, 260]]) {
        for (const rotate of [0, 37, -180]) {
          const g = shapeGeometry(spec(id, { rotate, size: 0.8 }), w, h)!;
          expect(g.polys.length, id).toBeGreaterThan(0);
          for (const p of g.polys) {
            expect(p.length, id).toBeGreaterThanOrEqual(3);
            for (const [x, y] of p) expect(Number.isFinite(x) && Number.isFinite(y), id).toBe(true);
          }
          const mask = rasterise(g.polys, w, h);
          const covered = sum(mask) / (w * h);
          expect(covered, `${id} ${w}x${h}`).toBeGreaterThan(0.04);
        }
      }
    }
  });

  it('keeps an unturned shape inside the box when it is sized to fit', () => {
    for (const { id } of SHAPES) {
      const g = shapeGeometry(spec(id), 240, 160)!;
      for (const p of g.polys) for (const [x, y] of p) {
        expect(x, id).toBeGreaterThanOrEqual(-1.5);
        expect(x, id).toBeLessThanOrEqual(241.5);
        expect(y, id).toBeGreaterThanOrEqual(-1.5);
        expect(y, id).toBeLessThanOrEqual(161.5);
      }
    }
  });

  it('rasterises a circle with about the right area and smooth edges', () => {
    const polys: Pt[][] = [Array.from({ length: 200 }, (_, i) => [50 + 30 * Math.cos((i / 200) * 2 * Math.PI), 50 + 30 * Math.sin((i / 200) * 2 * Math.PI)] as Pt)];
    const mask = rasterise(polys, 100, 100);
    expect(sum(mask)).toBeCloseTo(Math.PI * 900, -1.5);
    expect(mask[50 * 100 + 50]).toBe(255);
    expect(mask[0]).toBe(0);
    expect(new Set(mask).size).toBeGreaterThan(8);
  });

  it('joins overlapping pieces rather than cancelling them (a cloud has no holes)', () => {
    const g = shapeGeometry(spec('cloud'), 200, 200)!;
    const mask = rasterise(g.polys, 200, 200);
    expect(mask[100 * 200 + 100]).toBe(255);
    expect(mask[110 * 200 + 70]).toBe(255);
  });

  it('turns and moves a shape', () => {
    const base = shapeGeometry(spec('triangle'), 200, 200)!.polys[0];
    const moved = shapeGeometry(spec('triangle', { x: 0.25, y: 0.75 }), 200, 200)!.polys[0];
    expect(moved[0][0] - base[0][0]).toBeCloseTo(-50, 5);
    expect(moved[0][1] - base[0][1]).toBeCloseTo(50, 5);
    const turned = shapeGeometry(spec('triangle', { rotate: 180 }), 200, 200)!.polys[0];
    expect(turned[0][1]).toBeGreaterThan(100);
  });

  it('a turned shape is shrunk to stay inside the picture', () => {
    for (const id of ['gallery', 'postage', 'film']) {
      const g = shapeGeometry(spec(id, { rotate: 20 }), 300, 160)!;
      for (const p of g.polys) for (const [x, y] of p) {
        expect(x, id).toBeGreaterThanOrEqual(-0.5);
        expect(x, id).toBeLessThanOrEqual(300.5);
        expect(y, id).toBeGreaterThanOrEqual(-0.5);
        expect(y, id).toBeLessThanOrEqual(160.5);
      }
    }
  });

  it('size changes the area', () => {
    const big = sum(rasterise(shapeGeometry(spec('circle', { size: 1 }), 200, 200)!.polys, 200, 200));
    const small = sum(rasterise(shapeGeometry(spec('circle', { size: 0.5 }), 200, 200)!.polys, 200, 200));
    expect(small / big).toBeCloseTo(0.25, 1);
  });

  it('fit decides between filling the box and keeping the shape', () => {
    const fill = shapeGeometry(spec('circle', { fit: 'fill' }), 300, 100)!.polys[0];
    const square = shapeGeometry(spec('circle', { fit: 'square' }), 300, 100)!.polys[0];
    const width = (p: Pt[]) => Math.max(...p.map((q) => q[0])) - Math.min(...p.map((q) => q[0]));
    expect(width(fill)).toBeCloseTo(300, 0);
    expect(width(square)).toBeCloseTo(100, 0);
  });

  it('shape settings change the shape', () => {
    const points = (n: number) => shapeGeometry(spec('star', { param: n }), 200, 200)!.polys[0].length;
    expect(points(8)).toBeGreaterThan(points(5));
    const teethLow = shapeGeometry(spec('postage', { param: 8 }), 300, 200)!.polys[0].length;
    const teethHigh = shapeGeometry(spec('postage', { param: 24 }), 300, 200)!.polys[0].length;
    expect(teethHigh).toBeGreaterThan(teethLow);
  });
});

describe('layers', () => {
  const picture = (w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([200, 40, 40, 255], i * 4);
    return data;
  };

  it('clips the picture to the shape and leaves the corners clear', () => {
    const data = picture(100, 100);
    applyShapeLayer(data, buildShapeLayer(spec('circle'), 100, 100)!);
    expect(data[(50 * 100 + 50) * 4 + 3]).toBe(255);
    expect(data[3]).toBe(0);
  });

  it('cuts a hole when inverted', () => {
    const data = picture(100, 100);
    applyShapeLayer(data, buildShapeLayer(spec('circle', { invert: true }), 100, 100)!);
    expect(data[(50 * 100 + 50) * 4 + 3]).toBe(0);
    expect(data[3]).toBe(255);
  });

  it('lays a border just inside the edge, in its colour, even where the shape meets the picture edge', () => {
    const data = picture(100, 100);
    applyShapeLayer(data, buildShapeLayer(spec('gallery', { rim: 0.1, rimColor: '#0000ff', mat: 0, line: false }), 100, 100)!);
    const at = (x: number, y: number) => [...data.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 4)];
    expect(at(50, 3)).toEqual([0, 0, 255, 255]);
    expect(at(3, 50)).toEqual([0, 0, 255, 255]);
    expect(at(50, 50)).toEqual([200, 40, 40, 255]);
  });

  it('puts a mat inside the border', () => {
    const data = picture(100, 100);
    applyShapeLayer(data, buildShapeLayer(spec('gallery', { rim: 0.1, rimColor: '#0000ff', mat: 0.1, matColor: '#00ff00', line: false }), 100, 100)!);
    const at = (x: number, y: number) => [...data.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 4)];
    expect(at(50, 4)).toEqual([0, 0, 255, 255]);
    expect(at(50, 15)).toEqual([0, 255, 0, 255]);
    expect(at(50, 30)).toEqual([200, 40, 40, 255]);
  });

  it('a photo print has a thicker bottom, and a film strip has holes', () => {
    expect(isWindowed('polaroid')).toBe(true);
    expect(isWindowed('circle')).toBe(false);
    const data = picture(200, 200);
    applyShapeLayer(data, buildShapeLayer(spec('polaroid'), 200, 200)!);
    const a = (x: number, y: number) => [...data.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
    expect(a(100, 5)).toEqual([255, 255, 255]);
    expect(a(100, 80)).toEqual([200, 40, 40]);
    expect(a(100, 180)).toEqual([255, 255, 255]);
    const film = picture(300, 200);
    applyShapeLayer(film, buildShapeLayer(spec('film'), 300, 200)!);
    const px = (x: number, y: number) => [...film.slice((y * 300 + x) * 4, (y * 300 + x) * 4 + 3)];
    expect(px(100, 100)).toEqual([200, 40, 40]);
    expect(px(2, 2)).toEqual([17, 17, 17]);
    const light = Array.from({ length: 300 }, (_, x) => px(x, 14)).filter((c) => c[0] > 200 && c[2] > 200).length;
    expect(light).toBeGreaterThan(20);
  });

  it('a very large picture is worked out smaller and still ends up the right size', () => {
    const layer = buildShapeLayer(spec('porthole'), 3000, 2400)!;
    expect(layer.keep.length).toBe(3000 * 2400);
    expect(layer.keep[1200 * 3000 + 1500]).toBe(255);
    expect(layer.keep[0]).toBe(0);
    expect(layer.paint![(1200 * 3000 + 1500) * 4 + 3]).toBe(0);
    // Just inside the left end of the circle there is border, with its colour intact.
    const edge = (1200 * 3000 + 1500 - 1190) * 4;
    expect(layer.paint![edge + 3]).toBeGreaterThan(200);
    expect(layer.paint![edge]).toBeGreaterThan(120);
  });

  it('no shape means no layer and no work', () => {
    expect(buildShapeLayer(NO_SHAPE, 50, 50)).toBeNull();
    expect(shaper(NO_SHAPE, 50, 50)).toBeNull();
  });
});

describe('storing', () => {
  it('reads back a damaged or unknown shape as none, and fixes out-of-range numbers', () => {
    expect(normaliseShape(undefined)).toEqual(NO_SHAPE);
    expect(normaliseShape({ id: 'nope' })).toEqual(NO_SHAPE);
    const s = normaliseShape({ id: 'star', size: 9, rotate: 'x', x: -3, param: 100, rimColor: 'red', rim: 5 });
    expect(s.size).toBe(1);
    expect(s.rotate).toBe(0);
    expect(s.x).toBe(0);
    expect(s.param).toBe(12);
    expect(s.rimColor).toBe('#ffffff');
    expect(s.rim).toBe(0.25);
  });

  it('a shape makes an edit non-plain, and survives being saved', () => {
    expect(isNeutral(NEUTRAL_EDIT)).toBe(true);
    const edit = { ...NEUTRAL_EDIT, shape: spec('heart') };
    expect(isNeutral(edit)).toBe(false);
    expect(normaliseEdit(JSON.parse(JSON.stringify(edit))).shape).toEqual(edit.shape);
    expect(normaliseEdit({}).shape).toEqual(NO_SHAPE);
  });

  it('a GIF edit keeps its shape, and old ones without one still read', () => {
    expect(isNeutralGif(normaliseGifEdit({}))).toBe(true);
    const edit = { ...NEUTRAL_GIF, shape: spec('postage') };
    expect(isNeutralGif(edit)).toBe(false);
    expect(normaliseGifEdit(JSON.parse(JSON.stringify(edit))).shape).toEqual(edit.shape);
  });

  it('every colour a shape starts with can be picked, so one is always shown as chosen', () => {
    const palette = new Set(SHAPE_COLORS.map((c) => c.value));
    for (const { id } of SHAPES) {
      const s = spec(id);
      expect(palette.has(s.rimColor), id).toBe(true);
      expect(palette.has(s.matColor), id).toBe(true);
      expect(shapeDef(id)).toBeTruthy();
      expect(previewPath(id).length).toBeGreaterThan(10);
    }
  });
});

describe('library growth and border looks', () => {
  it('offers a big library in four groups', () => {
    expect(SHAPES.length).toBeGreaterThanOrEqual(60);
    for (const [c, n] of [['cutouts', 15], ['fun', 15], ['stamps', 10], ['frames', 14]] as const) expect(SHAPES.filter((s) => s.category === c).length, c).toBeGreaterThanOrEqual(n);
  });

  it('keeps every id that earlier versions could have stored', () => {
    for (const id of ['circle', 'rounded', 'heart', 'postage', 'ticket', 'gallery', 'oval', 'porthole', 'polaroid', 'film']) expect(shapeDef(id), id).toBeTruthy();
    expect(normaliseShape({ id: 'oval', size: 0.9 }).id).toBe('oval');
  });

  it('screen-like frames are windowed so their border is part of the shape', () => {
    for (const id of ['phone', 'tv', 'browser', 'cinema', 'instax', 'polaroid', 'film']) expect(isWindowed(id), id).toBe(true);
  });

  it('every border look uses colours the picker offers and is shown as chosen once applied', () => {
    const palette = new Set(SHAPE_COLORS.map((c) => c.value));
    for (const { id, look } of BORDER_LOOKS) {
      expect(palette.has(look.rimColor), id).toBe(true);
      expect(palette.has(look.matColor), id).toBe(true);
      expect(lookOf({ ...NO_SHAPE, ...look }), id).toBe(id);
    }
  });

  it('a border look fits any shape: it draws a border round a cut-out', () => {
    const gold = BORDER_LOOKS.find((l) => l.id === 'gold')!.look;
    const plain = buildShapeLayer(spec('star'), 120, 120)!;
    const framed = buildShapeLayer(spec('star', gold), 120, 120)!;
    expect(plain.paint).toBeNull();
    expect(framed.paint).not.toBeNull();
    expect(Array.from(framed.paint!).some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
  });

  it('says which shapes keep their proportions, so the crop can be squared for them', () => {
    expect(naturalRatio(spec('circle'))).toBe(1);
    expect(naturalRatio(spec('heart'))).toBe(1);
    expect(naturalRatio(spec('postage'))).toBeNull();
    expect(naturalRatio(spec('phone'))).toBeNull();
    expect(naturalRatio(spec('circle', { fit: 'fill' }))).toBeNull();
    expect(naturalRatio(NO_SHAPE)).toBeNull();
  });

  it('draws the shape over the crop as a path that dims what is cut away', () => {
    expect(shapeOutline(NO_SHAPE, 100, 100)).toBe('');
    const path = shapeOutline(spec('paw'), 200, 150);
    expect(path.startsWith('M0 0H200V150H0Z')).toBe(true);
    expect(path.length).toBeGreaterThan(80);
  });
});

describe.skipIf(!process.env.DUMP_SHAPES)('contact sheet', () => {
  it('draws every shape on a picture', () => {
    const cell = 160;
    const cols = 8;
    const rows = Math.ceil(SHAPES.length / cols);
    const W = cell * cols;
    const H = cell * rows;
    const sheet = new Uint8Array(W * H * 3).fill(60);
    SHAPES.forEach((s, n) => {
      const w = cell - 8;
      const h = Math.round((cell - 8) * 0.75);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([40 + (x * 200) / w, 80 + (y * 150) / h, 200 - (x * 120) / w, 255], (y * w + x) * 4);
      applyShapeLayer(data, buildShapeLayer(spec(s.id), w, h)!);
      const ox = (n % cols) * cell + 4;
      const oy = Math.floor(n / cols) * cell + 4;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const a = data[(y * w + x) * 4 + 3] / 255;
        for (let c = 0; c < 3; c++) {
          const o = ((oy + y) * W + ox + x) * 3 + c;
          sheet[o] = data[(y * w + x) * 4 + c] * a + sheet[o] * (1 - a);
        }
      }
    });
    writeFileSync('/tmp/shapes.ppm', Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), Buffer.from(sheet)]));
  });
});
