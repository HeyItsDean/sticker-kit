// A library of shapes to cut a sticker into: basic shapes, stamp and ticket edges, and picture frames. Each shape is a
// list of corner points; the picture is clipped to it, and a border (paper, frame, mat) can be laid just inside the edge.
// Everything here is plain arithmetic on pixel data, so it works for still pictures and for every frame of a GIF alike,
// and it is tested without a browser.

import { distances } from './outline';

export type Pt = [number, number];
export type ShapeCategory = 'cutouts' | 'fun' | 'stamps' | 'frames';
export type ShapeFit = 'auto' | 'fill' | 'square';

export interface ShapeSpec {
  /** Which shape. Empty for none. */
  id: string;
  /** How much of the picture's box the shape takes, 0.3–1. */
  size: number;
  /** Degrees, clockwise. */
  rotate: number;
  /** Centre of the shape as fractions of the picture. */
  x: number;
  y: number;
  /** The shape's own setting (points, teeth, rounding…). Its meaning and range belong to the shape. */
  param: number;
  /** `fill` stretches the shape to the box, `square` keeps it in proportion, `auto` lets the shape choose. */
  fit: ShapeFit;
  /** Cut the shape out as a hole instead of keeping what is inside it. */
  invert: boolean;
  /** Border thickness just inside the edge, as a share of the shorter side. */
  rim: number;
  rimColor: string;
  /** A second, inner band (a picture mount), same units. */
  mat: number;
  matColor: string;
  /** A thin line where the border meets the picture. */
  line: boolean;
}

export const NO_SHAPE: ShapeSpec = {
  id: '',
  size: 1,
  rotate: 0,
  x: 0.5,
  y: 0.5,
  param: 0,
  fit: 'auto',
  invert: false,
  rim: 0,
  rimColor: '#ffffff',
  mat: 0,
  matColor: '#f5efe0',
  line: false,
};

/** Colours offered for borders. The shapes' own looks use only these, so one is always shown as chosen. */
export const SHAPE_COLORS = [
  { name: 'White', value: '#ffffff' },
  { name: 'Cream', value: '#f5efe0' },
  { name: 'Ink', value: '#111111' },
  { name: 'Gold', value: '#c9a227' },
  { name: 'Wood', value: '#7a4a21' },
  { name: 'Steel', value: '#8a96a3' },
  { name: 'Yellow', value: '#ffd400' },
  { name: 'Pink', value: '#ff4fa3' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Green', value: '#22c55e' },
];

type Look = Partial<Pick<ShapeSpec, 'rim' | 'rimColor' | 'mat' | 'matColor' | 'line'>>;

interface Geometry {
  polys: Pt[][];
  /** Where the picture shows, for frames whose border is not an even band (a photo print, a film strip). */
  window?: Pt[][];
  /** Small holes painted on the border, such as the sprocket holes of film. */
  dots?: Pt[][];
}

interface ShapeDef {
  id: string;
  label: string;
  category: ShapeCategory;
  /** Built in a unit box (−1…1) and scaled to fit, rather than built at the real size. */
  unit: boolean;
  /** Stretches to the picture's box unless the person asks otherwise (stamps and frames do). */
  fills: boolean;
  param?: { label: string; min: number; max: number; step: number; def: number };
  look?: Look;
  build(param: number, hw: number, hh: number): Geometry;
}

const TAU = Math.PI * 2;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

// ---------------------------------------------------------------------------------------------
// Building blocks. Screen coordinates: x to the right, y down.

const ellipse = (cx: number, cy: number, rx: number, ry: number, n = 96): Pt[] =>
  Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * TAU) * rx, cy + Math.sin((i / n) * TAU) * ry] as Pt);

/** A closed shape drawn by its distance from the centre at each angle, starting at the top. */
const polar = (n: number, radius: (angle: number) => number): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * TAU;
    const r = radius(t);
    return [Math.sin(t) * r, -Math.cos(t) * r] as Pt;
  });

const regular = (k: number): Pt[] => polar(k, () => 1);

const star = (k: number, inner: number): Pt[] => polar(k * 2, (t) => (Math.round((t / TAU) * k * 2) % 2 === 0 ? 1 : inner));

const rect = (hw: number, hh: number): Pt[] => [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];

function quad(a: Pt, b: Pt, c: Pt, steps = 7): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]);
  }
  return out;
}

/** Rounds every corner by up to `radius`, never more than half of either side. */
function rounded(points: Pt[], radius: number): Pt[] {
  if (radius <= 0) return points;
  const out: Pt[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const v = points[i];
    const a = points[(i + n - 1) % n];
    const b = points[(i + 1) % n];
    const la = Math.hypot(a[0] - v[0], a[1] - v[1]);
    const lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
    const d = Math.min(radius, la / 2, lb / 2);
    if (d <= 0) {
      out.push(v);
      continue;
    }
    out.push(...quad([v[0] + ((a[0] - v[0]) / la) * d, v[1] + ((a[1] - v[1]) / la) * d], v, [v[0] + ((b[0] - v[0]) / lb) * d, v[1] + ((b[1] - v[1]) / lb) * d]));
  }
  return out;
}

/** Scales and centres shapes so the whole fits the unit box, keeping its proportions. */
function fitUnit(polys: Pt[][]): Pt[][] {
  const [x0, y0, x1, y1] = bounds(polys);
  const s = 2 / Math.max(x1 - x0, y1 - y0, 1e-9);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return polys.map((p) => p.map(([x, y]) => [(x - cx) * s, (y - cy) * s] as Pt));
}

/** Stretches shapes so their outline touches all four sides of the unit box. */
function stretchUnit(polys: Pt[][]): Pt[][] {
  const [x0, y0, x1, y1] = bounds(polys);
  const sx = 2 / Math.max(x1 - x0, 1e-9);
  const sy = 2 / Math.max(y1 - y0, 1e-9);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return polys.map((p) => p.map(([x, y]) => [(x - cx) * sx, (y - cy) * sy] as Pt));
}

function bounds(polys: Pt[][]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

const area = (p: Pt[]) => {
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    sum += x0 * y1 - x1 * y0;
  }
  return sum / 2;
};

/** Every piece wound the same way, so overlapping pieces join into one shape instead of cancelling out. */
const wound = (polys: Pt[][]): Pt[][] => polys.map((p) => (area(p) < 0 ? [...p].reverse() : p));

/** Walks a side from `from` to `to`, shaping its edge. `offset(s)` is how far outward the edge sits `s` along the side. */
function side(from: Pt, to: Pt, outward: Pt, samples: [number, number][]): Pt[] {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const dx = (to[0] - from[0]) / length;
  const dy = (to[1] - from[1]) / length;
  return samples.map(([s, o]) => [from[0] + dx * s + outward[0] * o, from[1] + dy * s + outward[1] * o] as Pt);
}

type EdgeKind = 'perf' | 'scallop' | 'zigzag' | 'wave' | 'torn';

/** A rectangle whose edges are perforated, scalloped, zigzag, wavy or torn, with teeth about `cell` wide. */
function edgeRect(hw: number, hh: number, cell: number, kind: EdgeKind, seed = 1): Pt[] {
  const c = clamp(cell, 2, Math.min(hw, hh) * 0.9);
  const amp = kind === 'perf' ? 0 : kind === 'scallop' ? c / 2 : kind === 'zigzag' ? c * 0.38 : kind === 'wave' ? c * 0.24 : c * 0.22;
  const ex = Math.max(1, hw - amp);
  const ey = Math.max(1, hh - amp);
  const corners: Pt[] = [[-ex, -ey], [ex, -ey], [ex, ey], [-ex, ey]];
  const outwards: Pt[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let state = seed * 9301 + 49297;
  const random = () => ((state = (state * 9301 + 49297) % 233280) / 233280);
  const out: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const from = corners[k];
    const to = corners[(k + 1) % 4];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const count = Math.max(1, Math.round(length / c));
    const cl = length / count;
    const samples: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      const s0 = i * cl;
      if (kind === 'perf') {
        const r = cl * 0.3;
        samples.push([s0, 0]);
        for (let j = 0; j <= 8; j++) {
          const phi = Math.PI * (1 - j / 8);
          samples.push([s0 + cl / 2 + r * Math.cos(phi), -r * Math.sin(phi)]);
        }
      } else if (kind === 'scallop') {
        for (let j = 0; j < 9; j++) {
          const phi = Math.PI * (1 - j / 8);
          samples.push([s0 + cl / 2 + (cl / 2) * Math.cos(phi), (cl / 2) * Math.sin(phi)]);
        }
      } else if (kind === 'zigzag') {
        samples.push([s0, 0], [s0 + cl / 2, amp]);
      } else if (kind === 'wave') {
        for (let j = 0; j < 8; j++) samples.push([s0 + (cl * j) / 8, amp * Math.sin((j / 8) * TAU)]);
      } else {
        samples.push([s0, (random() - 0.5) * 2 * amp], [s0 + cl / 2, (random() - 0.5) * 2 * amp]);
      }
    }
    out.push(...side(from, to, outwards[k], samples));
  }
  return out;
}

/** A rectangle with round bites out of it: the middle of the left and right sides (a ticket) and/or the corners (a coupon). */
function notched(hw: number, hh: number, r: number, middle: boolean, cornersToo: boolean): Pt[] {
  const corners: Pt[] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  const outwards: Pt[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const out: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const from = corners[k];
    const to = corners[(k + 1) % 4];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const samples: [number, number][] = [];
    if (cornersToo) for (let j = 0; j <= 8; j++) samples.push([r * Math.sin((j / 8) * (Math.PI / 2)), -r * Math.cos((j / 8) * (Math.PI / 2))]);
    else samples.push([0, 0]);
    // Ticket bites are on the two short ends, so they sit on the left and right sides only.
    if (middle && (k === 1 || k === 3)) {
      for (let j = 0; j <= 10; j++) {
        const phi = Math.PI * (1 - j / 10);
        samples.push([length / 2 + r * Math.cos(phi), -r * Math.sin(phi)]);
      }
    }
    if (cornersToo) samples.push([length - r, 0]);
    out.push(...side(from, to, outwards[k], samples));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The shapes.

const single = (poly: Pt[]): Geometry => ({ polys: [poly] });
const unitShape = (build: (p: number) => Pt[][]) => (p: number): Geometry => ({ polys: fitUnit(build(p)) });

const heart = (): Pt[] =>
  Array.from({ length: 120 }, (_, i) => {
    const t = (i / 120) * TAU;
    return [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))] as Pt;
  });

function moon(d: number): Pt[] {
  const R = 1;
  const r = 0.86;
  const x = (d * d + R * R - r * r) / (2 * d);
  const y = Math.sqrt(Math.max(0, R * R - x * x));
  const top = Math.atan2(y, x);
  const out: Pt[] = [];
  for (let i = 0; i <= 60; i++) {
    const a = top + ((TAU - 2 * top) * i) / 60;
    out.push([Math.cos(a), Math.sin(a)]);
  }
  const phi = Math.atan2(y, x - d);
  for (let i = 1; i < 60; i++) {
    const a = TAU - phi - ((TAU - 2 * phi) * i) / 60;
    out.push([d + r * Math.cos(a), r * Math.sin(a)]);
  }
  return out;
}

const drop = (): Pt[] =>
  Array.from({ length: 100 }, (_, i) => {
    const t = (i / 100) * TAU;
    return [Math.sin(t) * Math.sin(t / 2), -Math.cos(t)] as Pt;
  });

function shield(): Pt[] {
  const right = quad([1, 0.15], [1, 0.75], [0, 1], 14);
  const left = quad([0, 1], [-1, 0.75], [-1, 0.15], 14);
  return [[-1, -0.9], [1, -0.9], ...right, ...left];
}

const cloud = (): Pt[][] => [
  ellipse(-0.52, 0.18, 0.42, 0.42),
  ellipse(-0.1, -0.12, 0.55, 0.55),
  ellipse(0.46, 0.12, 0.46, 0.46),
  rounded(rect(0.85, 0.38).map(([x, y]) => [x, y + 0.3] as Pt), 0.38),
];

function bubble(): Pt[][] {
  const body = rounded(rect(1, 0.72).map(([x, y]) => [x, y - 0.22] as Pt), 0.4);
  const tail: Pt[] = [[-0.55, 0.3], [-0.78, 0.98], [-0.05, 0.4]];
  return [body, tail];
}

function arch(): Pt[] {
  const top = Array.from({ length: 49 }, (_, i) => {
    const a = Math.PI + (Math.PI * i) / 48;
    return [Math.cos(a) * 0.8, -0.2 + Math.sin(a) * 0.8] as Pt;
  });
  return [...top, [0.8, 1], [-0.8, 1]];
}

function plus(arm: number): Pt[] {
  const a = arm;
  return rounded(
    [[-a, -1], [a, -1], [a, -a], [1, -a], [1, a], [a, a], [a, 1], [-a, 1], [-a, a], [-1, a], [-1, -a], [-a, -a]],
    a * 0.45,
  );
}

const blob = (seed: number): Pt[] =>
  polar(120, (t) => 0.82 + 0.1 * Math.sin(2 * t + seed) + 0.07 * Math.sin(3 * t + 2 * seed) + 0.05 * Math.sin(5 * t + 3 * seed));


const sparkle = (p: number): Pt[] =>
  Array.from({ length: 160 }, (_, i) => {
    const t = (i / 160) * TAU;
    const c = Math.cos(t);
    const s = Math.sin(t);
    return [Math.sign(c) * Math.abs(c) ** p, Math.sign(s) * Math.abs(s) ** p] as Pt;
  });

const bolt = (): Pt[] => rounded([[0.1, -1], [-0.6, 0.2], [-0.1, 0.2], [-0.3, 1], [0.6, -0.3], [0.1, -0.3], [0.5, -1]], 0.04);

function ghost(): Pt[] {
  const top = Array.from({ length: 41 }, (_, i) => {
    const a = Math.PI + (Math.PI * i) / 40;
    return [Math.cos(a) * 0.8, -0.1 + Math.sin(a) * 0.85] as Pt;
  });
  const feet: Pt[] = [];
  const n = 4;
  for (let k = 0; k < n; k++) {
    const x0 = 0.8 - (1.6 * k) / n;
    const x1 = 0.8 - (1.6 * (k + 1)) / n;
    for (let j = 0; j <= 6; j++) {
      const t = j / 6;
      feet.push([x0 + (x1 - x0) * t, 0.95 - Math.sin(t * Math.PI) * 0.22]);
    }
  }
  return [...top, ...feet];
}

const paw = (): Pt[][] => [
  ellipse(0, 0.38, 0.58, 0.46, 60),
  ellipse(-0.82, -0.12, 0.2, 0.3, 40),
  ellipse(-0.3, -0.62, 0.22, 0.32, 40),
  ellipse(0.3, -0.62, 0.22, 0.32, 40),
  ellipse(0.82, -0.12, 0.2, 0.3, 40),
];

const cat = (): Pt[][] => [
  ellipse(0, 0.12, 0.9, 0.78, 80),
  [[-0.88, -0.05], [-0.8, -1], [-0.1, -0.55]],
  [[0.88, -0.05], [0.8, -1], [0.1, -0.55]],
];

const bear = (): Pt[][] => [ellipse(0, 0.12, 0.8, 0.74, 80), ellipse(-0.62, -0.64, 0.3, 0.3, 40), ellipse(0.62, -0.64, 0.3, 0.3, 40)];

const leaf = (): Pt[] => [...quad([0, -1], [1.15, -0.05], [0, 1], 24), ...quad([0, 1], [-1.15, -0.05], [0, -1], 24).slice(1, -1)];

const pin = (): Pt[] => drop().map(([x, y]) => [x, -y] as Pt);

const tag = (): Pt[] => rounded([[-1, -0.5], [0.5, -0.5], [1, 0], [0.5, 0.5], [-1, 0.5]], 0.1);

const banner = (): Pt[] => [[-1, -0.45], [1, -0.45], [0.8, 0], [1, 0.45], [-1, 0.45], [-0.8, 0]];

const arrow = (): Pt[] => rounded([[-1, -0.3], [0.1, -0.3], [0.1, -0.75], [1, 0], [0.1, 0.75], [0.1, 0.3], [-1, 0.3]], 0.06);

const thought = (): Pt[][] => [...cloud().map((p) => p.map(([x, y]) => [x, y - 0.25] as Pt)), ellipse(-0.45, 0.78, 0.14, 0.11, 30), ellipse(-0.7, 1.0, 0.08, 0.06, 24)];

const house = (): Pt[] => rounded([[-0.82, -0.08], [0, -0.95], [0.82, -0.08], [0.82, 0.9], [-0.82, 0.9]], 0.05);

const gear = (n: number): Pt[] =>
  polar(n * 16, (t) => 0.8 + 0.2 * clamp(Math.cos(n * t) * 2.5 + 0.4, 0, 1));

const crown = (): Pt[] => rounded([[-1, 0.7], [-1, -0.6], [-0.5, 0.05], [0, -0.8], [0.5, 0.05], [1, -0.6], [1, 0.7]], 0.05);

const dome = (): Pt[] => [
  ...Array.from({ length: 61 }, (_, i) => {
    const a = Math.PI + (Math.PI * i) / 60;
    return [Math.cos(a), Math.sin(a)] as Pt;
  }),
];

/** A rectangle with its two short ends zigzagged, like torn washi tape. */
function tape(hw: number, hh: number, cell: number): Pt[] {
  const n = Math.max(2, Math.round((2 * hh) / cell));
  const amp = Math.min(hw * 0.25, cell * 0.5);
  const right: Pt[] = [];
  const left: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const y = -hh + (2 * hh * i) / n;
    right.push([hw - (i % 2 === 0 ? 0 : amp), y]);
    left.push([-hw + (i % 2 === 0 ? 0 : amp), hh - (y + hh)]);
  }
  return [...right, ...left];
}

/** A rectangle with its four corners cut off straight (a label), `cut` being the share of the shorter side. */
const chamfered = (hw: number, hh: number, cut: number): Pt[] => {
  const c = Math.min(cut * 2 * Math.min(hw, hh), hw, hh);
  return [[-hw + c, -hh], [hw - c, -hh], [hw, -hh + c], [hw, hh - c], [hw - c, hh], [-hw + c, hh], [-hw, hh - c], [-hw, -hh + c]];
};

/** A scalloped circle: `n` round bumps. */
const seal = (n: number): Pt[] => polar(n * 24, (t) => 0.9 + 0.1 * Math.abs(Math.cos((n * t) / 2)) ** 0.6);

/** The picture window of a screen-like frame: a rounded rectangle inset by `inset` on each side, extra `top` and `bottom`. */
const inset = (hw: number, hh: number, left: number, top: number, bottom: number, radius: number): Pt[] =>
  rounded([[-hw + left, -hh + top], [hw - left, -hh + top], [hw - left, hh - bottom], [-hw + left, hh - bottom]], radius);

const DEFS: ShapeDef[] = [
  // ---- Basic
  { id: 'circle', label: 'Circle', category: 'cutouts', unit: true, fills: false, build: () => single(ellipse(0, 0, 1, 1, 120)) },
  {
    id: 'rounded', label: 'Rounded', category: 'cutouts', unit: false, fills: false,
    param: { label: 'Corners', min: 0, max: 1, step: 0.01, def: 0.28 },
    build: (p, hw, hh) => single(rounded(rect(hw, hh), p * Math.min(hw, hh))),
  },
  {
    id: 'squircle', label: 'Squircle', category: 'cutouts', unit: true, fills: false,
    param: { label: 'Squareness', min: 2.5, max: 8, step: 0.1, def: 4 },
    build: (p) => single(Array.from({ length: 120 }, (_, i) => {
      const t = (i / 120) * TAU;
      const c = Math.cos(t);
      const s = Math.sin(t);
      return [Math.sign(c) * Math.abs(c) ** (2 / p), Math.sign(s) * Math.abs(s) ** (2 / p)] as Pt;
    })),
  },
  { id: 'pill', label: 'Pill', category: 'cutouts', unit: false, fills: true, build: (_p, hw, hh) => single(rounded(rect(hw, hh), Math.min(hw, hh))) },
  {
    id: 'triangle', label: 'Triangle', category: 'cutouts', unit: true, fills: false,
    param: { label: 'Rounding', min: 0, max: 0.8, step: 0.01, def: 0.12 },
    build: unitShape((p) => [rounded(regular(3), p)]),
  },
  { id: 'diamond', label: 'Diamond', category: 'cutouts', unit: true, fills: false, param: { label: 'Rounding', min: 0, max: 0.8, step: 0.01, def: 0 }, build: unitShape((p) => [rounded(regular(4), p)]) },
  { id: 'pentagon', label: 'Pentagon', category: 'cutouts', unit: true, fills: false, param: { label: 'Rounding', min: 0, max: 0.8, step: 0.01, def: 0.08 }, build: unitShape((p) => [rounded(regular(5), p)]) },
  { id: 'hexagon', label: 'Hexagon', category: 'cutouts', unit: true, fills: false, param: { label: 'Rounding', min: 0, max: 0.8, step: 0.01, def: 0.08 }, build: unitShape((p) => [rounded(regular(6), p)]) },
  { id: 'octagon', label: 'Octagon', category: 'cutouts', unit: true, fills: false, param: { label: 'Rounding', min: 0, max: 0.8, step: 0.01, def: 0.04 }, build: unitShape((p) => [rounded(regular(8), p)]) },
  {
    id: 'star', label: 'Star', category: 'fun', unit: true, fills: false,
    param: { label: 'Points', min: 3, max: 12, step: 1, def: 5 },
    build: unitShape((p) => [rounded(star(Math.round(p), p <= 4 ? 0.5 : 0.46), 0.04)]),
  },
  {
    id: 'burst', label: 'Burst', category: 'fun', unit: true, fills: false,
    param: { label: 'Points', min: 6, max: 32, step: 1, def: 16 },
    build: unitShape((p) => [star(Math.round(p), 0.74)]),
  },
  {
    id: 'badge', label: 'Badge', category: 'cutouts', unit: true, fills: false,
    param: { label: 'Teeth', min: 10, max: 48, step: 1, def: 24 },
    build: unitShape((p) => [rounded(star(Math.round(p), 0.91), 0.02)]),
  },
  {
    id: 'flower', label: 'Flower', category: 'fun', unit: true, fills: false,
    param: { label: 'Petals', min: 3, max: 12, step: 1, def: 6 },
    build: unitShape((p) => [polar(160, (t) => 0.72 + 0.28 * Math.cos(Math.round(p) * t))]),
  },
  { id: 'heart', label: 'Heart', category: 'fun', unit: true, fills: false, build: unitShape(() => [heart()]) },
  { id: 'plus', label: 'Plus', category: 'cutouts', unit: true, fills: false, param: { label: 'Arm width', min: 0.2, max: 0.7, step: 0.01, def: 0.36 }, build: unitShape((p) => [plus(p)]) },
  { id: 'moon', label: 'Moon', category: 'fun', unit: true, fills: false, param: { label: 'Bite', min: 0.35, max: 1.2, step: 0.01, def: 0.62 }, build: unitShape((p) => [moon(p)]) },
  { id: 'drop', label: 'Drop', category: 'fun', unit: true, fills: false, build: unitShape(() => [drop()]) },
  { id: 'cloud', label: 'Cloud', category: 'fun', unit: true, fills: false, build: unitShape(() => cloud()) },
  { id: 'bubble', label: 'Speech', category: 'fun', unit: true, fills: false, build: unitShape(() => bubble()) },
  { id: 'shield', label: 'Shield', category: 'cutouts', unit: true, fills: false, build: unitShape(() => [shield()]) },
  { id: 'arch', label: 'Arch', category: 'cutouts', unit: true, fills: false, build: unitShape(() => [arch()]) },
  { id: 'blob', label: 'Blob', category: 'cutouts', unit: true, fills: false, param: { label: 'Shuffle', min: 1, max: 12, step: 1, def: 3 }, build: unitShape((p) => [blob(p)]) },

  { id: 'ellipse', label: 'Oval', category: 'cutouts', unit: true, fills: true, build: () => single(ellipse(0, 0, 1, 1, 120)) },
  { id: 'kite', label: 'Kite', category: 'cutouts', unit: true, fills: false, param: { label: 'Rounding', min: 0, max: 0.8, step: 0.01, def: 0.05 }, build: unitShape((p) => [rounded([[0, -1], [0.7, -0.2], [0, 1], [-0.7, -0.2]], p)]) },
  { id: 'slant', label: 'Slant', category: 'cutouts', unit: true, fills: true, param: { label: 'Lean', min: 0.1, max: 0.8, step: 0.01, def: 0.4 }, build: (p) => single([[-1 + p, -1], [1, -1], [1 - p, 1], [-1, 1]]) },
  { id: 'dome', label: 'Dome', category: 'cutouts', unit: true, fills: true, build: unitShape(() => [dome()]) },
  { id: 'sparkle', label: 'Sparkle', category: 'fun', unit: true, fills: false, param: { label: 'Pinch', min: 1.6, max: 5, step: 0.1, def: 3 }, build: unitShape((p) => [sparkle(p)]) },
  { id: 'bolt', label: 'Bolt', category: 'fun', unit: true, fills: false, build: unitShape(() => [bolt()]) },
  { id: 'ghost', label: 'Ghost', category: 'fun', unit: true, fills: false, build: unitShape(() => [ghost()]) },
  { id: 'paw', label: 'Paw', category: 'fun', unit: true, fills: false, build: unitShape(() => paw()) },
  { id: 'cat', label: 'Cat', category: 'fun', unit: true, fills: false, build: unitShape(() => cat()) },
  { id: 'bear', label: 'Bear', category: 'fun', unit: true, fills: false, build: unitShape(() => bear()) },
  { id: 'crown', label: 'Crown', category: 'fun', unit: true, fills: false, build: unitShape(() => [crown()]) },
  { id: 'leaf', label: 'Leaf', category: 'fun', unit: true, fills: false, build: unitShape(() => [leaf()]) },
  { id: 'pin', label: 'Pin', category: 'fun', unit: true, fills: false, build: unitShape(() => [pin()]) },
  { id: 'thought', label: 'Thought', category: 'fun', unit: true, fills: false, build: unitShape(() => thought()) },
  { id: 'tag', label: 'Tag', category: 'fun', unit: true, fills: false, build: unitShape(() => [tag()]) },
  { id: 'banner', label: 'Banner', category: 'fun', unit: true, fills: true, build: unitShape(() => [banner()]) },
  { id: 'arrow', label: 'Arrow', category: 'fun', unit: true, fills: false, build: unitShape(() => [arrow()]) },
  { id: 'house', label: 'House', category: 'fun', unit: true, fills: false, build: unitShape(() => [house()]) },
  { id: 'gear', label: 'Gear', category: 'fun', unit: true, fills: false, param: { label: 'Teeth', min: 5, max: 16, step: 1, def: 9 }, build: unitShape((p) => [gear(Math.round(p))]) },

  // ---- Stamps and tickets. Teeth counts are along the longer side; the teeth are the same size all round.
  {
    id: 'postage', label: 'Postage', category: 'stamps', unit: false, fills: true,
    param: { label: 'Teeth', min: 6, max: 30, step: 1, def: 14 },
    look: { rim: 0.075, rimColor: '#ffffff', line: true },
    build: (p, hw, hh) => single(edgeRect(hw, hh, (2 * Math.max(hw, hh)) / p, 'perf')),
  },
  {
    id: 'scallop', label: 'Scallop', category: 'stamps', unit: false, fills: true,
    param: { label: 'Scallops', min: 4, max: 24, step: 1, def: 10 },
    look: { rim: 0.06, rimColor: '#f5efe0' },
    build: (p, hw, hh) => single(edgeRect(hw, hh, (2 * Math.max(hw, hh)) / p, 'scallop')),
  },
  {
    id: 'zigzag', label: 'Zigzag', category: 'stamps', unit: false, fills: true,
    param: { label: 'Zigs', min: 6, max: 40, step: 1, def: 18 },
    build: (p, hw, hh) => single(edgeRect(hw, hh, (2 * Math.max(hw, hh)) / p, 'zigzag')),
  },
  {
    id: 'wave', label: 'Wave', category: 'stamps', unit: false, fills: true,
    param: { label: 'Waves', min: 4, max: 30, step: 1, def: 10 },
    build: (p, hw, hh) => single(edgeRect(hw, hh, (2 * Math.max(hw, hh)) / p, 'wave')),
  },
  {
    id: 'torn', label: 'Torn', category: 'stamps', unit: false, fills: true,
    param: { label: 'Shuffle', min: 1, max: 20, step: 1, def: 4 },
    build: (p, hw, hh) => single(edgeRect(hw, hh, (2 * Math.max(hw, hh)) / 44, 'torn', Math.round(p))),
  },
  {
    id: 'ticket', label: 'Ticket', category: 'stamps', unit: false, fills: true,
    param: { label: 'Notch', min: 0.04, max: 0.3, step: 0.01, def: 0.13 },
    build: (p, hw, hh) => single(notched(hw, hh, p * 2 * Math.min(hw, hh), true, false)),
  },
  {
    id: 'coupon', label: 'Coupon', category: 'stamps', unit: false, fills: true,
    param: { label: 'Corners', min: 0.04, max: 0.3, step: 0.01, def: 0.12 },
    look: { rim: 0.04, rimColor: '#ffffff', line: true },
    build: (p, hw, hh) => single(notched(hw, hh, p * 2 * Math.min(hw, hh), false, true)),
  },
  {
    id: 'postmark', label: 'Postmark', category: 'stamps', unit: true, fills: false,
    param: { label: 'Teeth', min: 8, max: 40, step: 1, def: 22 },
    look: { rim: 0.07, rimColor: '#ffffff', line: true },
    build: (p) => single(polar(400, (t) => 1 - 0.07 * (0.5 + 0.5 * Math.cos(Math.round(p) * t)) ** 6)),
  },

  {
    id: 'seal', label: 'Seal', category: 'stamps', unit: true, fills: false,
    param: { label: 'Scallops', min: 8, max: 40, step: 1, def: 20 },
    look: { rim: 0.05, rimColor: '#f5efe0', line: true },
    build: (p) => single(seal(Math.round(p))),
  },
  {
    id: 'label', label: 'Label', category: 'stamps', unit: false, fills: true,
    param: { label: 'Corner cut', min: 0.05, max: 0.45, step: 0.01, def: 0.2 },
    look: { rim: 0.045, rimColor: '#f5efe0', line: true },
    build: (p, hw, hh) => single(chamfered(hw, hh, p)),
  },
  {
    id: 'diecut', label: 'Die-cut', category: 'stamps', unit: false, fills: true,
    param: { label: 'Corners', min: 0.05, max: 1, step: 0.01, def: 0.3 },
    look: { rim: 0.04, rimColor: '#ffffff' },
    build: (p, hw, hh) => single(rounded(rect(hw, hh), p * Math.min(hw, hh))),
  },
  {
    id: 'tape', label: 'Tape', category: 'stamps', unit: false, fills: true,
    param: { label: 'Teeth', min: 4, max: 30, step: 1, def: 12 },
    look: { rim: 0, line: false },
    build: (p, hw, hh) => single(tape(hw, hh, (2 * hh) / p)),
  },

  // ---- Frames
  {
    id: 'gallery', label: 'Gallery', category: 'frames', unit: false, fills: true,
    look: { rim: 0.06, rimColor: '#c9a227', mat: 0.04, matColor: '#f5efe0', line: true },
    build: (_p, hw, hh) => single(rect(hw, hh)),
  },
  {
    id: 'wood', label: 'Wood', category: 'frames', unit: false, fills: true,
    look: { rim: 0.075, rimColor: '#7a4a21', mat: 0, line: true },
    build: (_p, hw, hh) => single(rect(hw, hh)),
  },
  {
    id: 'modern', label: 'Modern', category: 'frames', unit: false, fills: true,
    look: { rim: 0.025, rimColor: '#111111', mat: 0.06, matColor: '#ffffff', line: false },
    build: (_p, hw, hh) => single(rect(hw, hh)),
  },
  {
    id: 'antique', label: 'Antique', category: 'frames', unit: false, fills: true,
    param: { label: 'Corners', min: 0.05, max: 0.25, step: 0.01, def: 0.12 },
    look: { rim: 0.055, rimColor: '#c9a227', mat: 0.035, matColor: '#f5efe0', line: true },
    build: (p, hw, hh) => single(notched(hw, hh, p * 2 * Math.min(hw, hh), false, true)),
  },
  {
    id: 'oval', label: 'Oval frame', category: 'frames', unit: true, fills: true,
    look: { rim: 0.06, rimColor: '#c9a227', mat: 0.035, matColor: '#f5efe0', line: true },
    build: () => single(ellipse(0, 0, 1, 1, 140)),
  },
  {
    id: 'porthole', label: 'Porthole', category: 'frames', unit: true, fills: false,
    look: { rim: 0.09, rimColor: '#8a96a3', mat: 0, line: true },
    build: () => single(ellipse(0, 0, 1, 1, 140)),
  },
  {
    id: 'window', label: 'Window', category: 'frames', unit: true, fills: true,
    look: { rim: 0.07, rimColor: '#ffffff', mat: 0, line: true },
    build: unitShape(() => [arch()]),
  },
  {
    id: 'polaroid', label: 'Photo print', category: 'frames', unit: false, fills: true,
    param: { label: 'Border', min: 0.03, max: 0.12, step: 0.005, def: 0.06 },
    look: { rimColor: '#ffffff' },
    build: (p, hw, hh) => {
      const t = p * 2 * Math.min(hw, hh);
      const bottom = Math.min(t * 3.4, hh * 0.9);
      const top = -hh + t;
      const base = hh - bottom;
      return { polys: [rect(hw, hh)], window: [[[-hw + t, top], [hw - t, top], [hw - t, Math.max(top + 4, base)], [-hw + t, Math.max(top + 4, base)]]] };
    },
  },
  {
    id: 'film', label: 'Film strip', category: 'frames', unit: false, fills: true,
    param: { label: 'Band', min: 0.08, max: 0.24, step: 0.005, def: 0.15 },
    look: { rimColor: '#111111' },
    build: (p, hw, hh) => {
      const band = Math.min(p * 2 * hh, hh * 0.8);
      const hole = band * 0.46;
      const step = band * 0.95;
      const count = Math.max(1, Math.floor((2 * hw - step * 0.5) / step));
      const dots: Pt[][] = [];
      for (let i = 0; i < count; i++) {
        const cx = -hw + (2 * hw * (i + 0.5)) / count;
        for (const cy of [-hh + band / 2, hh - band / 2]) dots.push(rounded(rect(hole / 2, hole / 2).map(([x, y]) => [x + cx, y + cy] as Pt), hole * 0.25));
      }
      return { polys: [rect(hw, hh)], window: [rect(hw, hh - band)], dots };
    },
  },
  {
    id: 'instax', label: 'Instant', category: 'frames', unit: false, fills: true,
    param: { label: 'Border', min: 0.03, max: 0.1, step: 0.005, def: 0.05 },
    look: { rimColor: '#ffffff' },
    build: (p, hw, hh) => {
      const t = p * 2 * Math.min(hw, hh);
      return { polys: [rounded(rect(hw, hh), t * 0.5)], window: [rect(hw - t, hh - t * 2.6).map(([x, y]) => [x, y - t * 0.8] as Pt)] };
    },
  },
  {
    id: 'phone', label: 'Phone', category: 'frames', unit: false, fills: true,
    param: { label: 'Bezel', min: 0.03, max: 0.1, step: 0.005, def: 0.05 },
    look: { rimColor: '#111111' },
    build: (p, hw, hh) => {
      const t = p * 2 * Math.min(hw, hh);
      const r = Math.min(hw, hh) * 0.28;
      return { polys: [rounded(rect(hw, hh), r)], window: [inset(hw, hh, t, t * 1.7, t * 1.7, r * 0.55)], dots: [ellipse(0, -hh + t * 0.85, t * 0.28, t * 0.28, 24)] };
    },
  },
  {
    id: 'tv', label: 'Old TV', category: 'frames', unit: false, fills: true,
    param: { label: 'Bezel', min: 0.04, max: 0.14, step: 0.005, def: 0.08 },
    look: { rimColor: '#7a4a21' },
    build: (p, hw, hh) => {
      const t = p * 2 * Math.min(hw, hh);
      return { polys: [rounded(rect(hw, hh), Math.min(hw, hh) * 0.22)], window: [inset(hw, hh, t, t, t, Math.min(hw, hh) * 0.16)] };
    },
  },
  {
    id: 'browser', label: 'Browser', category: 'frames', unit: false, fills: true,
    param: { label: 'Bar', min: 0.08, max: 0.22, step: 0.005, def: 0.13 },
    look: { rimColor: '#111111' },
    build: (p, hw, hh) => {
      const bar = p * 2 * Math.min(hw, hh);
      const r = bar * 0.16;
      const dots = [0, 1, 2].map((i) => ellipse(-hw + bar * (0.6 + i * 0.5), -hh + bar / 2, r, r, 20));
      return { polys: [rounded(rect(hw, hh), bar * 0.3)], window: [inset(hw, hh, bar * 0.12, bar, bar * 0.12, bar * 0.1)], dots };
    },
  },
  {
    id: 'cinema', label: 'Cinema', category: 'frames', unit: false, fills: true,
    param: { label: 'Bars', min: 0.06, max: 0.3, step: 0.005, def: 0.14 },
    look: { rimColor: '#111111' },
    build: (p, hw, hh) => ({ polys: [rect(hw, hh)], window: [rect(hw, hh - Math.min(p * 2 * hh, hh * 0.8))] }),
  },
  {
    id: 'comic', label: 'Comic', category: 'frames', unit: false, fills: true,
    look: { rim: 0.045, rimColor: '#111111', mat: 0, line: false },
    build: (_p, hw, hh) => single(rounded(rect(hw, hh), Math.min(hw, hh) * 0.04)),
  },
  {
    id: 'heartframe', label: 'Heart frame', category: 'frames', unit: true, fills: false,
    look: { rim: 0.05, rimColor: '#ff4fa3', mat: 0.03, matColor: '#ffffff', line: true },
    build: unitShape(() => [heart()]),
  },
  {
    id: 'hexframe', label: 'Hex frame', category: 'frames', unit: true, fills: false,
    look: { rim: 0.055, rimColor: '#c9a227', mat: 0.03, matColor: '#f5efe0', line: true },
    build: unitShape(() => [rounded(regular(6), 0.06)]),
  },
];

export const SHAPES: readonly { id: string; label: string; category: ShapeCategory }[] = DEFS.map(({ id, label, category }) => ({ id, label, category }));

export const SHAPE_CATEGORIES: { id: ShapeCategory; label: string }[] = [
  { id: 'cutouts', label: 'Cutouts' },
  { id: 'fun', label: 'Fun' },
  { id: 'stamps', label: 'Stamps' },
  { id: 'frames', label: 'Frames' },
];

const BY_ID = new Map(DEFS.map((d) => [d.id, d]));

export const shapeDef = (id: string): ShapeDef | undefined => BY_ID.get(id);

/** True for frames whose border is part of the shape (a photo print, a film strip) rather than an even band you can thicken. */
export const isWindowed = (id: string): boolean => !!BY_ID.get(id)?.build(BY_ID.get(id)!.param?.def ?? 0, 1, 1).window;

/** What choosing this shape sets: its own setting and its usual border. Size, turn and position are left as they were. */
export function shapeChoice(id: string): Partial<ShapeSpec> {
  const def = BY_ID.get(id);
  if (!def) return { id: '' };
  return { id, param: def.param?.def ?? 0, fit: 'auto', invert: false, rim: 0, mat: 0, line: false, ...def.look };
}

// ---------------------------------------------------------------------------------------------
// Reading a stored spec

const num = (value: unknown, fallback: number, low: number, high: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? clamp(value, low, high) : fallback;
const hex = (value: unknown, fallback: string) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);

/** A spec read back from storage: each part checked, anything missing taken from the defaults. */
export function normaliseShape(raw: unknown): ShapeSpec {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const def = typeof saved.id === 'string' ? BY_ID.get(saved.id) : undefined;
  if (!def) return NO_SHAPE;
  const p = def.param;
  return {
    id: def.id,
    size: num(saved.size, 1, 0.2, 1),
    rotate: num(saved.rotate, 0, -180, 180),
    x: num(saved.x, 0.5, 0, 1),
    y: num(saved.y, 0.5, 0, 1),
    param: p ? num(saved.param, p.def, p.min, p.max) : 0,
    fit: saved.fit === 'fill' || saved.fit === 'square' ? saved.fit : 'auto',
    invert: saved.invert === true,
    rim: num(saved.rim, 0, 0, 0.25),
    rimColor: hex(saved.rimColor, NO_SHAPE.rimColor),
    mat: num(saved.mat, 0, 0, 0.2),
    matColor: hex(saved.matColor, NO_SHAPE.matColor),
    line: saved.line === true,
  };
}

// ---------------------------------------------------------------------------------------------
// Drawing, from the shape out to pixels

/** The shape's points at `width` × `height`, turned and moved into place. Null when there is no shape. */
export function shapeGeometry(spec: ShapeSpec, width: number, height: number): Geometry | null {
  const def = BY_ID.get(spec.id);
  if (!def) return null;
  const fill = spec.fit === 'fill' || (spec.fit === 'auto' && def.fills);
  const hw = Math.max(1, ((fill ? width : Math.min(width, height)) / 2) * spec.size);
  const hh = Math.max(1, ((fill ? height : Math.min(width, height)) / 2) * spec.size);
  const param = def.param ? clamp(spec.param, def.param.min, def.param.max) : 0;

  let built: Geometry;
  if (def.unit) {
    const unit = def.build(param, 1, 1);
    const polys = fill ? stretchUnit(unit.polys) : unit.polys;
    built = { polys: polys.map((p) => p.map(([x, y]) => [x * hw, y * hh] as Pt)) };
  } else {
    built = def.build(param, hw, hh);
  }

  const angle = (spec.rotate * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = spec.x * width;
  const cy = spec.y * height;
  // Turned, a wide shape would stick out past the picture, so it is shrunk just enough to stay inside while it turns.
  const [tx0, ty0, tx1, ty1] = bounds(built.polys.map((p) => p.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos] as Pt)));
  const k = Math.min(1, width / Math.max(tx1 - tx0, 1e-9), height / Math.max(ty1 - ty0, 1e-9));
  const place = (polys?: Pt[][]) => polys && wound(polys.map((p) => p.map(([x, y]) => [cx + (x * cos - y * sin) * k, cy + (x * sin + y * cos) * k] as Pt)));
  return { polys: place(built.polys)!, window: place(built.window), dots: place(built.dots) };
}

/** Coverage 0–255 of the shapes on a `width` × `height` grid. Overlapping pieces join (non-zero winding), edges are smooth. */
export function rasterise(polys: Pt[][], width: number, height: number): Uint8ClampedArray {
  const SUB = 4;
  const acc = new Float32Array(width * height);
  interface Edge { x0: number; y0: number; x1: number; y1: number; dir: number }
  const edges: Edge[] = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[(i + 1) % poly.length];
      if (ay === by) continue;
      edges.push(ay < by ? { x0: ax, y0: ay, x1: bx, y1: by, dir: 1 } : { x0: bx, y0: by, x1: ax, y1: ay, dir: -1 });
    }
  }
  edges.sort((a, b) => a.y0 - b.y0);
  const crossings: [number, number][] = [];
  for (let sub = 0; sub < height * SUB; sub++) {
    const y = (sub + 0.5) / SUB;
    crossings.length = 0;
    for (const e of edges) {
      if (e.y0 > y) break;
      if (y < e.y1) crossings.push([e.x0 + ((y - e.y0) * (e.x1 - e.x0)) / (e.y1 - e.y0), e.dir]);
    }
    if (!crossings.length) continue;
    crossings.sort((a, b) => a[0] - b[0]);
    const row = Math.floor(sub / SUB) * width;
    let winding = 0;
    for (let i = 0; i < crossings.length - 1; i++) {
      winding += crossings[i][1];
      if (winding === 0) continue;
      const xa = clamp(crossings[i][0], 0, width);
      const xb = clamp(crossings[i + 1][0], 0, width);
      if (xb <= xa) continue;
      const ia = Math.floor(xa);
      const ib = Math.min(width - 1, Math.floor(xb));
      if (ia === ib) acc[row + ia] += (xb - xa) / SUB;
      else {
        acc[row + ia] += (ia + 1 - xa) / SUB;
        for (let x = ia + 1; x < ib; x++) acc[row + x] += 1 / SUB;
        acc[row + ib] += (xb - ib) / SUB;
      }
    }
  }
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, acc[i]) * 255);
  return out;
}

export interface ShapeLayer {
  width: number;
  height: number;
  /** How much of the picture stays at each pixel, 0–255. */
  keep: Uint8ClampedArray;
  /** Border colour laid over the picture (RGBA), or null when there is none. */
  paint: Uint8ClampedArray | null;
}

const rgb = (hexColour: string): [number, number, number] => {
  const n = parseInt(hexColour.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const darker = (c: [number, number, number], by: number): [number, number, number] => [c[0] * (1 - by), c[1] * (1 - by), c[2] * (1 - by)];
const cover = (inside: number) => Math.max(0, Math.min(1, inside + 0.5));

const MAX_WORK = 3_000_000;

/** A layer scaled up to `width` × `height`, smoothly. Colour is blended with its coverage so a border's edge does not darken. */
function enlarge(layer: ShapeLayer | null, width: number, height: number): ShapeLayer | null {
  if (!layer) return null;
  const { width: sw, height: sh } = layer;
  const keep = new Uint8ClampedArray(width * height);
  const paint = layer.paint ? new Uint8ClampedArray(width * height * 4) : null;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / height - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / width - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
      const at = [y0 * sw + x0, y0 * sw + x1, y1 * sw + x0, y1 * sw + x1];
      const o = y * width + x;
      let k = 0;
      for (let j = 0; j < 4; j++) k += layer.keep[at[j]] * w[j];
      keep[o] = k;
      if (paint && layer.paint) {
        let a = 0, r = 0, g = 0, b = 0;
        for (let j = 0; j < 4; j++) {
          const pa = layer.paint[at[j] * 4 + 3] * w[j];
          a += pa;
          r += layer.paint[at[j] * 4] * pa;
          g += layer.paint[at[j] * 4 + 1] * pa;
          b += layer.paint[at[j] * 4 + 2] * pa;
        }
        if (a > 0) {
          paint[o * 4] = r / a;
          paint[o * 4 + 1] = g / a;
          paint[o * 4 + 2] = b / a;
          paint[o * 4 + 3] = a;
        }
      }
    }
  }
  return { width, height, keep, paint };
}

let lastLayer: { key: string; layer: ShapeLayer | null } | undefined;

/** Works out what a shape does to a `width` × `height` picture: what stays, and the border laid over it. The last answer is kept, so dragging a slider that doesn't change it costs nothing. */
export function buildShapeLayer(spec: ShapeSpec, width: number, height: number): ShapeLayer | null {
  if (!spec.id) return null;
  const key = JSON.stringify([spec, width, height]);
  if (lastLayer?.key === key) return lastLayer.layer;
  // A very large picture is worked out smaller and scaled up, so a phone does not run out of memory on the distance maths.
  const shrink = Math.sqrt(MAX_WORK / (width * height));
  const layer = shrink < 1 ? enlarge(work(spec, Math.max(8, Math.round(width * shrink)), Math.max(8, Math.round(height * shrink))), width, height) : work(spec, width, height);
  lastLayer = { key, layer };
  return layer;
}

function work(spec: ShapeSpec, width: number, height: number): ShapeLayer | null {
  const g = shapeGeometry(spec, width, height);
  if (!g) return null;
  const silhouette = rasterise(g.polys, width, height);
  const total = width * height;

  if (spec.invert) {
    const keep = new Uint8ClampedArray(total);
    for (let i = 0; i < total; i++) keep[i] = 255 - silhouette[i];
    return { width, height, keep, paint: null };
  }

  const colour = rgb(spec.rimColor);
  const paint = new Uint8ClampedArray(total * 4);

  if (g.window) {
    // A border that is not an even band: it is whatever lies between the outer shape and the window.
    const window = rasterise(g.window, width, height);
    for (let i = 0; i < total; i++) {
      const ring = silhouette[i] * (1 - window[i] / 255);
      paint[i * 4] = colour[0];
      paint[i * 4 + 1] = colour[1];
      paint[i * 4 + 2] = colour[2];
      paint[i * 4 + 3] = ring;
    }
    if (g.dots) {
      const dots = rasterise(g.dots, width, height);
      const light: [number, number, number] = [236, 232, 220];
      for (let i = 0; i < total; i++) {
        const a = (dots[i] / 255) * (silhouette[i] / 255);
        if (a <= 0) continue;
        const existing = paint[i * 4 + 3] / 255;
        const out = a + existing * (1 - a);
        for (let c = 0; c < 3; c++) paint[i * 4 + c] = (light[c] * a + paint[i * 4 + c] * existing * (1 - a)) / out;
        paint[i * 4 + 3] = out * 255;
      }
    }
    return { width, height, keep: window, paint };
  }

  const side = Math.min(width, height);
  const rimPx = spec.rim * side;
  const matPx = spec.mat * side;
  if (rimPx <= 0 && matPx <= 0 && !spec.line) return { width, height, keep: silhouette, paint: null };

  // How far inside the edge each pixel is. The grid has a ring of "outside" added, so a shape touching the picture's edge still gets its border there.
  const w2 = width + 2;
  const outside = new Uint8Array(w2 * (height + 2));
  for (let y = 0; y < height + 2; y++) {
    for (let x = 0; x < w2; x++) {
      const inner = x > 0 && y > 0 && x <= width && y <= height;
      outside[y * w2 + x] = !inner || silhouette[(y - 1) * width + x - 1] < 128 ? 1 : 0;
    }
  }
  const far = distances(outside, w2, height + 2);

  const rim = rgb(spec.rimColor);
  const mat = rgb(spec.matColor);
  const line = darker(rim, 0.5);
  const lineWidth = Math.max(1, side * 0.008);
  const edge = rimPx + matPx;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (silhouette[i] === 0) continue;
      const inside = far[(y + 1) * w2 + x + 1] - 0.5;
      let r = 0, g2 = 0, b = 0, a = 0;
      const over = (c: [number, number, number], alpha: number) => {
        if (alpha <= 0) return;
        const out = alpha + a * (1 - alpha);
        r = (c[0] * alpha + r * a * (1 - alpha)) / out;
        g2 = (c[1] * alpha + g2 * a * (1 - alpha)) / out;
        b = (c[2] * alpha + b * a * (1 - alpha)) / out;
        a = out;
      };
      if (matPx > 0) over(mat, cover(edge - inside));
      if (spec.line && edge > 0) over(line, cover(lineWidth / 2 - Math.abs(inside - edge)));
      if (rimPx > 0) over(rim, cover(rimPx - inside));
      if (a <= 0) continue;
      paint[i * 4] = r;
      paint[i * 4 + 1] = g2;
      paint[i * 4 + 2] = b;
      paint[i * 4 + 3] = a * silhouette[i];
    }
  }
  return { width, height, keep: silhouette, paint };
}

/** Applies a layer to straight (not premultiplied) RGBA pixels of the same size, in place. */
export function applyShapeLayer(rgba: Uint8ClampedArray, layer: ShapeLayer): void {
  const { keep, paint } = layer;
  for (let i = 0; i < keep.length; i++) {
    const o = i * 4;
    const picture = (rgba[o + 3] * keep[i]) / 255;
    const q = paint ? paint[o + 3] / 255 : 0;
    if (q <= 0) {
      rgba[o + 3] = picture;
      continue;
    }
    const p = picture / 255;
    const out = q + p * (1 - q);
    for (let c = 0; c < 3; c++) rgba[o + c] = (paint![o + c] * q + rgba[o + c] * p * (1 - q)) / out;
    rgba[o + 3] = out * 255;
  }
}

/** A function that puts this shape on each frame of that size, or null when there is no shape. Built once so a whole GIF shares one layer. */
export function shaper(spec: ShapeSpec, width: number, height: number): ((rgba: Uint8ClampedArray) => void) | null {
  const layer = buildShapeLayer(spec, width, height);
  return layer ? (rgba) => applyShapeLayer(rgba, layer) : null;
}


/** Ready-made borders for any shape: how thick, what colour, whether there is a mat or a fine line. */
export const BORDER_LOOKS: { id: string; label: string; look: Required<Look> }[] = [
  { id: 'none', label: 'None', look: { rim: 0, rimColor: '#ffffff', mat: 0, matColor: '#f5efe0', line: false } },
  { id: 'sticker', label: 'Sticker', look: { rim: 0.035, rimColor: '#ffffff', mat: 0, matColor: '#f5efe0', line: false } },
  { id: 'paper', label: 'Paper', look: { rim: 0.05, rimColor: '#f5efe0', mat: 0, matColor: '#f5efe0', line: true } },
  { id: 'ink', label: 'Ink', look: { rim: 0.03, rimColor: '#111111', mat: 0, matColor: '#f5efe0', line: false } },
  { id: 'gold', label: 'Gold', look: { rim: 0.05, rimColor: '#c9a227', mat: 0.03, matColor: '#f5efe0', line: true } },
  { id: 'wood', label: 'Wood', look: { rim: 0.07, rimColor: '#7a4a21', mat: 0, matColor: '#f5efe0', line: true } },
  { id: 'mat', label: 'Mounted', look: { rim: 0.02, rimColor: '#111111', mat: 0.06, matColor: '#ffffff', line: false } },
  { id: 'pop', label: 'Pop', look: { rim: 0.045, rimColor: '#ff4fa3', mat: 0.025, matColor: '#ffd400', line: false } },
];

/** The looks that fit the spec's border exactly, so one can be shown as chosen. */
export const lookOf = (spec: Pick<ShapeSpec, 'rim' | 'rimColor' | 'mat' | 'matColor' | 'line'>): string | undefined =>
  BORDER_LOOKS.find(({ look }) => look.rim === spec.rim && look.mat === spec.mat && look.line === spec.line && (look.rim === 0 || look.rimColor === spec.rimColor) && (look.mat === 0 || look.matColor === spec.matColor))?.id;

/** The width-to-height of the box a shape wants, or null when it stretches to whatever the picture is. */
export function naturalRatio(spec: Pick<ShapeSpec, 'id' | 'fit'>): number | null {
  const def = BY_ID.get(spec.id);
  if (!def) return null;
  const fill = spec.fit === 'fill' || (spec.fit === 'auto' && def.fills);
  return fill ? null : 1;
}

/** An SVG path (in the picture's own pixels) of what is kept and what is cut away, to draw over the crop. */
export function shapeOutline(spec: ShapeSpec, width: number, height: number): string {
  const g = shapeGeometry(spec, width, height);
  if (!g) return '';
  const draw = (list: Pt[][]) => list.map((p) => `M${p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`).join('');
  return `M0 0H${width}V${height}H0Z` + draw(g.window ?? g.polys);
}

/** An SVG path of the shape in a −1…1 box, for the picker. */
export function previewPath(id: string): string {
  const def = BY_ID.get(id);
  if (!def) return '';
  const g = def.build(def.param?.def ?? 0, 1, 1);
  const polys = def.unit ? g.polys : g.polys;
  const draw = (list: Pt[][]) => list.map((p) => `M${p.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`).join('');
  return draw(polys) + (g.window ? draw(g.window) : '');
}

/** True when a shape is chosen, so the edit is not plain. */
export const hasShape = (spec: ShapeSpec) => spec.id !== '';
