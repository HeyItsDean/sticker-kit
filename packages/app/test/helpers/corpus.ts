// A small, repeatable set of pictures that stand for what people keep as stickers. Made in code so nothing is downloaded and
// every run sees the same pixels (a seeded random generator, no Math.random).

export interface Sample {
  id: string;
  label: string;
  width: number;
  height: number;
  frames: { rgba: Uint8ClampedArray; delay: number }[];
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Paint = (x: number, y: number) => [number, number, number, number];

function make(width: number, height: number, paint: Paint): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      out.set([r, g, b, a], (y * width + x) * 4);
    }
  }
  return out;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Soft coverage of a disc of radius r at distance d: 1 inside, 0 outside, a one-pixel ramp at the edge (anti-aliasing). */
const disc = (d: number, r: number) => clamp01(r - d + 0.5);

/** Value noise: smooth, random, repeatable. */
function noise(seed: number, scale: number) {
  const r = rng(seed);
  const n = 64;
  const grid = Array.from({ length: n * n }, () => r());
  const at = (i: number, j: number) => grid[((j % n) + n) % n * n + (((i % n) + n) % n)];
  return (x: number, y: number) => {
    const fx = x / scale;
    const fy = y / scale;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const s = (t: number) => t * t * (3 - 2 * t);
    const top = at(i, j) * (1 - s(u)) + at(i + 1, j) * s(u);
    const bottom = at(i, j + 1) * (1 - s(u)) + at(i + 1, j + 1) * s(u);
    return top * (1 - s(v)) + bottom * s(v);
  };
}

const SIDE = 384;

function cartoon(): Uint8ClampedArray {
  return make(SIDE, SIDE, (x, y) => {
    const c = SIDE / 2;
    const d = Math.hypot(x - c, y - c);
    const face = disc(d, 150);
    if (!face) return [0, 0, 0, 0];
    const eye = Math.max(disc(Math.hypot(x - 140, y - 150), 22), disc(Math.hypot(x - 244, y - 150), 22));
    const mouth = disc(Math.hypot(x - c, y - 210), 60) * (y > 215 ? 1 : 0) * (1 - disc(Math.hypot(x - c, y - 200), 52));
    const cheek = Math.max(disc(Math.hypot(x - 100, y - 210), 16), disc(Math.hypot(x - 284, y - 210), 16));
    const ring = disc(d, 150) * (1 - disc(d, 140));
    let col: [number, number, number] = [255, 205, 60];
    col = mix(col, [240, 130, 130], cheek);
    col = mix(col, [40, 30, 30], Math.max(eye, mouth, ring));
    return [col[0], col[1], col[2], Math.round(255 * face)];
  });
}

const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function lineArt(): Uint8ClampedArray {
  return make(SIDE, SIDE, (x, y) => {
    let ink = 0;
    for (let k = 0; k < 7; k++) {
      const cx = 60 + k * 45;
      const wave = 190 + 70 * Math.sin((x + k * 30) / 38);
      ink = Math.max(ink, clamp01(2.2 - Math.abs(y - wave - k * 4)));
      ink = Math.max(ink, clamp01(2 - Math.abs(Math.hypot(x - cx, y - 90) - 28)));
    }
    return [20, 20, 30, Math.round(ink * 255)];
  });
}

function pixelArt(): Uint8ClampedArray {
  const r = rng(7);
  const palette: [number, number, number][] = [[20, 12, 28], [68, 36, 52], [48, 52, 109], [78, 74, 78], [133, 76, 48], [52, 101, 36], [208, 70, 72], [117, 113, 97], [89, 125, 206], [210, 125, 44], [109, 170, 44], [210, 170, 153], [109, 194, 202], [218, 212, 94], [222, 238, 214], [255, 255, 255]];
  const cells = 32;
  const grid = Array.from({ length: cells * cells }, (_, i) => {
    const x = i % cells;
    const y = Math.floor(i / cells);
    const inside = Math.hypot(x - 15.5, y - 15.5) < 13 + (r() > 0.8 ? 1 : 0);
    return inside ? palette[Math.floor(r() * r() * 16)] : null;
  });
  const scale = 8;
  return make(cells * scale, cells * scale, (x, y) => {
    const c = grid[Math.floor(y / scale) * cells + Math.floor(x / scale)];
    return c ? [c[0], c[1], c[2], 255] : [0, 0, 0, 0];
  });
}

function photoCutout(): Uint8ClampedArray {
  const big = noise(3, 60);
  const mid = noise(5, 14);
  const fine = rng(11);
  return make(SIDE, SIDE, (x, y) => {
    const d = Math.hypot(x - SIDE / 2, (y - SIDE / 2) * 1.1);
    const cover = clamp01((150 - d) / 3);
    if (!cover) return [0, 0, 0, 0];
    const t = big(x, y) * 0.6 + mid(x, y) * 0.3 + (fine() - 0.5) * 0.12;
    const shade = 0.55 + 0.45 * (1 - d / 160);
    return [Math.round(clamp01(t * 1.1) * 255 * shade), Math.round(clamp01(t * 0.8 + 0.1) * 230 * shade), Math.round(clamp01(1 - t) * 200 * shade), Math.round(cover * 255)];
  });
}

function gradient(): Uint8ClampedArray {
  return make(SIDE, SIDE, (x, y) => {
    const d = Math.hypot(x - SIDE / 2, y - SIDE / 2);
    const cover = clamp01((170 - d) / 2);
    if (!cover) return [0, 0, 0, 0];
    const t = x / SIDE;
    const s = clamp01(1 - d / 170);
    return [Math.round(255 * (0.9 * t + 0.1)), Math.round(255 * (0.3 + 0.5 * s)), Math.round(255 * (1 - t) * 0.9 + 25), Math.round(cover * 255)];
  });
}

/** Black strokes that read like a word balloon or a meme caption. */
function textLike(): Uint8ClampedArray {
  const r = rng(21);
  const glyphs = Array.from({ length: 5 * 9 }, () => ({ w: 18 + Math.floor(r() * 14), bar: Math.floor(r() * 3), curve: r() > 0.5 }));
  return make(SIDE, 200, (x, y) => {
    const row = Math.floor((y - 16) / 36);
    if (row < 0 || row >= 5 || y < 16) return [255, 255, 255, 0];
    const ly = (y - 16) % 36;
    let x0 = 12;
    let cover = 0;
    for (let g = 0; g < 9; g++) {
      const glyph = glyphs[row * 9 + g];
      const lx = x - x0;
      if (lx >= 0 && lx < glyph.w) {
        const stem = clamp01(2.2 - Math.abs(lx - 3));
        const bar = clamp01(2.2 - Math.abs(ly - (8 + glyph.bar * 8))) * (lx < glyph.w - 2 ? 1 : 0);
        const bowl = glyph.curve ? clamp01(2.2 - Math.abs(Math.hypot(lx - glyph.w / 2, ly - 20) - 9)) : 0;
        cover = Math.max(cover, stem, bar, bowl);
      }
      x0 += glyph.w + 6;
    }
    return [10, 10, 10, Math.round(cover * 255)];
  });
}

function bouncing(): Sample['frames'] {
  const frames = [];
  for (let k = 0; k < 24; k++) {
    const cy = 60 + Math.abs(Math.sin((k / 24) * Math.PI)) * 120;
    frames.push({
      delay: 40,
      rgba: make(256, 256, (x, y) => {
        const body = disc(Math.hypot(x - 128, y - cy), 44);
        const shadow = disc(Math.hypot((x - 128) / 2, y - 230), 10) * 0.35;
        if (body) return mix2([240, 80, 60], [255, 220, 200], disc(Math.hypot(x - 112, y - cy + 14), 12) * 0.8, Math.round(body * 255));
        return [0, 0, 0, Math.round(shadow * 255)];
      }),
    });
  }
  return frames;
}

const mix2 = (a: [number, number, number], b: [number, number, number], t: number, alpha: number): [number, number, number, number] => {
  const m = mix(a, b, t);
  return [m[0], m[1], m[2], alpha];
};

function drifting(): Sample['frames'] {
  const base = noise(9, 40);
  const detail = noise(13, 9);
  const frames = [];
  for (let k = 0; k < 12; k++) {
    frames.push({
      delay: 80,
      rgba: make(256, 256, (x, y) => {
        const d = Math.hypot(x - 128, y - 128);
        const cover = clamp01((118 - d) / 2);
        if (!cover) return [0, 0, 0, 0];
        const t = base(x + k * 4, y) * 0.7 + detail(x, y + k * 3) * 0.3;
        return [Math.round(clamp01(t * 1.2) * 255), Math.round(clamp01(t * 0.7 + 0.2) * 255), Math.round(clamp01(1.1 - t) * 255), Math.round(cover * 255)];
      }),
    });
  }
  return frames;
}

export function corpus(): Sample[] {
  const still = (id: string, label: string, rgba: Uint8ClampedArray, width = SIDE, height = SIDE): Sample => ({ id, label, width, height, frames: [{ rgba, delay: 0 }] });
  return [
    still('flat', 'Flat cartoon', cartoon()),
    still('lineart', 'Line art', lineArt()),
    still('pixel', 'Pixel art', pixelArt(), 256, 256),
    still('photo', 'Photo cutout', photoCutout()),
    still('gradient', 'Gradients', gradient()),
    still('text', 'Text-like', textLike(), SIDE, 200),
    { id: 'anim-flat', label: 'Animated flat', width: 256, height: 256, frames: bouncing() },
    { id: 'anim-photo', label: 'Animated photographic', width: 256, height: 256, frames: drifting() },
  ];
}
