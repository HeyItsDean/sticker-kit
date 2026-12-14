// Real stickers on the map. Each sticker sits in the country it started from (the first stop of its trail), and the
// closer you look at a country the more of its stickers show and the bigger they get. Everything here is arithmetic on
// the countries already on the device: nothing is read from, or sent to, anywhere else.
import type { Sticker } from '@stickerkit/core';
import { project, type Country, type View, type World } from './world';

const RAD = Math.PI / 180;
/** The most stickers drawn at once, so a big collection stays smooth to turn. */
export const MAX_ON_MAP = 150;
/** Room one sticker gets on the map at the least, in screen pixels, and the most it grows to. */
const MIN_CELL = 40;
const MIN_SIZE = 26;
const MAX_SIZE = 72;

export interface Placed {
  sticker: Sticker;
  code: string;
  x: number;
  y: number;
  /** Size on screen in px. */
  size: number;
  depth: number;
}

interface Spread {
  /** Longest sides of the mainland's box, in degrees. */
  w: number;
  h: number;
  points: [number, number][];
  tries: number;
  bbox: [number, number, number, number];
  ring?: Float32Array;
  country?: Country;
}

const spreads = new Map<string, Spread>();

function inRing(ring: Float32Array, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]!, yi = ring[i + 1]!, xj = ring[j]!, yj = ring[j + 1]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const halton = (index: number, base: number): number => {
  let f = 1;
  let r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
};

function spreadOf(world: World, code: string): Spread {
  let s = spreads.get(code);
  if (s) return s;
  const country = world.byCode.get(code);
  const centre = world.centre(code) ?? [0, 0];
  if (!country) {
    s = { w: 1, h: 1, points: [[centre[0], centre[1]]], tries: 0, bbox: [centre[0], centre[1], centre[0], centre[1]] };
  } else {
    // The biggest piece (the mainland) holds the spread, so islands do not pull stickers into the sea.
    let ring = country.rings[0]!;
    let best = -1;
    for (const r of country.rings) {
      let lo = Infinity, hi = -Infinity, bottom = Infinity, top = -Infinity;
      for (let i = 0; i < r.length; i += 2) {
        lo = Math.min(lo, r[i]!);
        hi = Math.max(hi, r[i]!);
        bottom = Math.min(bottom, r[i + 1]!);
        top = Math.max(top, r[i + 1]!);
      }
      const area = (hi - lo) * (top - bottom);
      if (area > best) {
        best = area;
        ring = r;
      }
    }
    let lo = Infinity, hi = -Infinity, bottom = Infinity, top = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      lo = Math.min(lo, ring[i]!);
      hi = Math.max(hi, ring[i]!);
      bottom = Math.min(bottom, ring[i + 1]!);
      top = Math.max(top, ring[i + 1]!);
    }
    s = { w: Math.max(0.5, hi - lo), h: Math.max(0.5, top - bottom), points: [[centre[0], centre[1]]], tries: 0, bbox: [lo, bottom, hi, top], ring, country };
  }
  spreads.set(code, s);
  return s;
}

/** The nth place for a sticker inside a country: well spread however many are shown, always inside its land. */
function pointFor(s: Spread, n: number): [number, number] {
  while (s.points.length <= n && s.ring && s.tries < 4000) {
    s.tries++;
    const lon = s.bbox[0] + halton(s.tries, 2) * (s.bbox[2] - s.bbox[0]);
    const lat = s.bbox[1] + halton(s.tries, 3) * (s.bbox[3] - s.bbox[1]);
    if (inRing(s.ring, lon, lat)) s.points.push([lon, lat]);
  }
  if (s.points[n]) return s.points[n]!;
  // Too small to hold more: stack the rest around the middle.
  const [lon, lat] = s.points[0]!;
  const a = n * 2.4;
  const r = 0.4 * Math.sqrt(n);
  return [lon + Math.cos(a) * r, lat + Math.sin(a) * r];
}

/** The country a sticker sits in: where its trail began. */
export const homeOf = (sticker: Sticker): string | undefined => sticker.journey?.[0]?.place;

/** Stickers by country, newest arrivals first so they are the ones shown while there is little room. */
export function groupByCountry(stickers: Sticker[]): Map<string, Sticker[]> {
  const out = new Map<string, Sticker[]>();
  for (const s of stickers) {
    const code = homeOf(s);
    if (code) out.set(code, [...(out.get(code) ?? []), s]);
  }
  const last = (s: Sticker) => s.journey?.[s.journey.length - 1]?.day ?? 0;
  for (const list of out.values()) list.sort((a, b) => last(b) - last(a) || (a.id < b.id ? -1 : 1));
  return out;
}

/**
 * Which stickers show, where, and how big, for this view. `pxPerUnit` is how many screen pixels one globe radius is.
 * A country gets as many stickers as fit its size on screen at the least size, and they grow to fill the room.
 */
export function layoutStickers(
  world: World,
  groups: Map<string, Sticker[]>,
  view: View,
  pxPerUnit: number,
  halfX: number,
  halfY: number,
): Placed[] {
  const out: Placed[] = [];
  for (const [code, list] of groups) {
    const at = world.centre(code);
    if (!at) continue;
    const mid = project(at[0], at[1], view);
    // Skip countries that are well off screen or round the back (their middle is a good enough test, with a margin for their size).
    const spread = spreadOf(world, code);
    const diamUnits = Math.max(spread.w, spread.h) * RAD;
    if (!mid.front && Math.hypot(mid.x, mid.y) > 1 + diamUnits) continue;
    if (Math.abs(mid.x) > halfX + diamUnits || Math.abs(mid.y) > halfY + diamUnits) continue;
    const diam = diamUnits * pxPerUnit * Math.max(0.2, mid.depth);
    // Land fills about a third of a country's box, and stickers are not stacked across the edge, so count a third of it.
    const area = 0.33 * spread.w * RAD * pxPerUnit * (spread.h * RAD * pxPerUnit);
    const fit = Math.max(1, Math.floor(area / (MIN_CELL * MIN_CELL)));
    const shown = Math.min(list.length, fit);
    const size = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.sqrt(area / shown) * 0.7, Math.max(diam, MIN_SIZE) * 0.9));
    for (let i = 0; i < shown; i++) {
      const [lon, lat] = pointFor(spread, i);
      const p = project(lon, lat, view);
      if (!p.front || p.depth < 0.12) continue;
      if (Math.abs(p.x) > halfX + 0.1 || Math.abs(p.y) > halfY + 0.1) continue;
      out.push({ sticker: list[i]!, code, x: p.x, y: p.y, size: size * (0.55 + 0.45 * p.depth), depth: p.depth });
    }
  }
  if (out.length <= MAX_ON_MAP) return out;
  // Too many in view: keep the ones nearest the middle of the screen.
  return out.sort((a, b) => a.x * a.x + a.y * a.y - (b.x * b.x + b.y * b.y)).slice(0, MAX_ON_MAP);
}
