// The map: country shapes (Natural Earth 1:110m, public domain, see docs/JOURNEY.md) and the maths to draw them on a
// globe. The shapes are a bundled file loaded on first use, so the rest of the app never pays for it, and nothing here
// ever makes a request.
import { SMALL_PLACES } from './places';

export interface Country {
  code: string;
  name: string;
  lon: number;
  lat: number;
  rings: Float32Array[];
}

export interface World {
  countries: Country[];
  byCode: Map<string, Country>;
  /** Where a pin goes for any place, including the very small ones. */
  centre(code: string): readonly [lon: number, lat: number] | undefined;
}

type Packed = [string, string, number, number, number[][]];

/** Reads the packed file: each ring is whole numbers, first point absolute and the rest steps from the point before. */
export function unpack(file: { q: number; countries: Packed[] }): World {
  const countries = file.countries.map(([code, name, lon, lat, rings]): Country => ({
    code,
    name,
    lon,
    lat,
    rings: rings.map((flat) => {
      const out = new Float32Array(flat.length);
      let x = 0;
      let y = 0;
      for (let i = 0; i < flat.length; i += 2) {
        x = i === 0 ? flat[0]! : x + flat[i]!;
        y = i === 0 ? flat[1]! : y + flat[i + 1]!;
        out[i] = x / file.q;
        out[i + 1] = y / file.q;
      }
      return out;
    }),
  }));
  const byCode = new Map(countries.map((c) => [c.code, c]));
  const small = new Map(SMALL_PLACES.map(([code, lon, lat]) => [code, [lon, lat] as const]));
  return {
    countries,
    byCode,
    centre: (code) => {
      const c = byCode.get(code);
      return c ? [c.lon, c.lat] : small.get(code);
    },
  };
}

let loading: Promise<World> | undefined;
export function loadWorld(): Promise<World> {
  loading ??= import('./world.json').then((m) => unpack(m.default as unknown as { q: number; countries: Packed[] }));
  return loading;
}

/** Where a country sits and how far its land reaches from there, in radians. Used to skip countries that are nowhere near the view. */
const reach = new WeakMap<Country, { lon: number; lat: number; r: number }>();
export function countryReach(c: Country): { lon: number; lat: number; r: number } {
  let found = reach.get(c);
  if (found) return found;
  let lo = Infinity, hi = -Infinity, bottom = Infinity, top = -Infinity;
  for (const ring of c.rings)
    for (let i = 0; i < ring.length; i += 2) {
      lo = Math.min(lo, ring[i]!);
      hi = Math.max(hi, ring[i]!);
      bottom = Math.min(bottom, ring[i + 1]!);
      top = Math.max(top, ring[i + 1]!);
    }
  const lon = (lo + hi) / 2;
  const lat = (bottom + top) / 2;
  let r = 0;
  for (const ring of c.rings)
    for (let i = 0; i < ring.length; i += 2) r = Math.max(r, angle(lon, lat, ring[i]!, ring[i + 1]!));
  found = { lon, lat, r };
  reach.set(c, found);
  return found;
}

/** The angle between two places on the globe, in radians. */
export function angle(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const a = lat1 * RAD;
  const b = lat2 * RAD;
  return Math.acos(Math.min(1, Math.max(-1, Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos((lon2 - lon1) * RAD))));
}

/** Every place a person can pick, by name. */
export function allCodes(world: World): string[] {
  return [...world.countries.map((c) => c.code), ...SMALL_PLACES.map(([code]) => code)];
}

const RAD = Math.PI / 180;

export interface View {
  lon: number;
  lat: number;
}

/** Orthographic projection onto a unit disc. `front` is false for points on the far side. */
export function project(lon: number, lat: number, view: View): { x: number; y: number; front: boolean; depth: number } {
  const dl = (lon - view.lon) * RAD;
  const phi = lat * RAD;
  const phi0 = view.lat * RAD;
  const cosc = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dl);
  const x = Math.cos(phi) * Math.sin(dl);
  const y = Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dl);
  return { x, y: -y, front: cosc > 0, depth: cosc };
}

/** Path data for one country as seen from `view`. Points round the back are pressed onto the rim, rings wholly behind are left out. */
export function countryPath(country: Country, view: View): string {
  let d = '';
  for (const ring of country.rings) {
    let anyFront = false;
    let part = '';
    for (let i = 0; i < ring.length; i += 2) {
      const p = project(ring[i]!, ring[i + 1]!, view);
      let { x, y } = p;
      if (p.front) anyFront = true;
      else {
        const n = Math.hypot(x, y) || 1;
        x /= n;
        y /= n;
      }
      part += `${i === 0 ? 'M' : 'L'}${x.toFixed(3)} ${y.toFixed(3)}`;
    }
    if (anyFront) d += `${part}Z`;
  }
  return d;
}

/** Points along the shortest way between two places, for drawing a path across the globe. */
export function arc(a: readonly [number, number], b: readonly [number, number], steps = 24): [number, number][] {
  const v = (lon: number, lat: number) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)] as const;
  const p = v(a[0], a[1]);
  const q = v(b[0], b[1]);
  const dot = Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  const w = Math.acos(dot);
  if (w < 1e-6) return [[a[0], a[1]]];
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const s1 = Math.sin((1 - t) * w) / Math.sin(w);
    const s2 = Math.sin(t * w) / Math.sin(w);
    const x = s1 * p[0] + s2 * q[0];
    const y = s1 * p[1] + s2 * q[1];
    const z = s1 * p[2] + s2 * q[2];
    out.push([Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]);
  }
  return out;
}

function inRing(ring: Float32Array, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]!, yi = ring[i + 1]!, xj = ring[j]!, yj = ring[j + 1]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The country a position falls in, or the nearest known place if it is at sea or in somewhere too small to be drawn.
 * The position is only ever looked at here and then thrown away; just the country code is kept.
 */
export function countryAt(world: World, lon: number, lat: number): string | undefined {
  for (const c of world.countries) if (c.rings.some((r) => inRing(r, lon, lat))) return c.code;
  let best: string | undefined;
  let bestD = Infinity;
  const consider = (code: string, cl: number, ct: number) => {
    const d = (cl - lon) ** 2 + (ct - lat) ** 2;
    if (d < bestD) {
      bestD = d;
      best = code;
    }
  };
  for (const c of world.countries) consider(c.code, c.lon, c.lat);
  for (const [code, cl, ct] of SMALL_PLACES) consider(code, cl, ct);
  return best;
}
