// A sticker's journey: a short, anonymous trail of the places it has been shared from and received at. It is a
// documented, versioned part of a sticker's own record (`Sticker.journey`), travels in Sticker Kit's own share and sync
// formats, and is never written into a picture file or into a pack made for another app (see docs/JOURNEY.md).
//
// A hop holds four things and nothing else: a random id, what happened, the day, and the country. The id is made fresh
// for every hop, so two hops of one person can't be linked. There is no device id, no account, no coordinates.

import type { Library } from './library';
import type { Sticker } from './types';

export const JOURNEY_VERSION = 1;
/** Most hops kept on a sticker. When a trail is longer the origin and the latest ones stay. */
export const MAX_HOPS = 40;

/** made: where it first came into the world. shared: where it was sent from. received: where it arrived. */
export type HopKind = 'made' | 'shared' | 'received';
const KINDS: readonly HopKind[] = ['made', 'shared', 'received'];

export interface Hop {
  /** Random, new for every hop. Only used to tell a hop already held from a new one. */
  id: string;
  kind: HopKind;
  /** Whole days since 1970-01-01 UTC. No time of day. */
  day: number;
  /** Two-letter country code (ISO 3166-1 alpha-2). Country is as exact as a place gets. */
  place: string;
}

const HOP_ID = /^[0-9a-f]{12}$/;
const PLACE = /^[A-Z]{2}$/;
const DAY_MS = 86_400_000;

export const dayOf = (ms: number): number => Math.floor(ms / DAY_MS);

function randomId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function newHop(kind: HopKind, place: string, now: number = Date.now()): Hop {
  if (!PLACE.test(place)) throw new Error('A hop needs a two-letter country code');
  return { id: randomId(), kind, day: dayOf(now), place };
}

/** Keeps only valid hops of something that should be a trail. Used for anything that comes from outside. */
export function cleanJourney(raw: unknown): Hop[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Hop[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { id, kind, day, place } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !HOP_ID.test(id) || seen.has(id)) continue;
    if (typeof kind !== 'string' || !KINDS.includes(kind as HopKind)) continue;
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 3_000_000) continue;
    if (typeof place !== 'string' || !PLACE.test(place)) continue;
    seen.add(id);
    out.push({ id, kind: kind as HopKind, day, place });
  }
  return capHops(out);
}

function capHops(hops: Hop[]): Hop[] {
  return hops.length <= MAX_HOPS ? hops : [hops[0]!, ...hops.slice(hops.length - (MAX_HOPS - 1))];
}

/** Two trails of the same sticker joined: every hop once, in order of day, equal days keeping the order they came in. */
export function mergeJourney(a: readonly Hop[] | undefined, b: readonly Hop[] | undefined): Hop[] {
  const all = [...(a ?? []), ...(b ?? [])];
  const seen = new Set<string>();
  const unique = all.filter((hop) => !seen.has(hop.id) && seen.add(hop.id));
  return capHops(
    unique
      .map((hop, index) => ({ hop, index }))
      .sort((x, y) => x.hop.day - y.hop.day || x.index - y.index)
      .map((x) => x.hop),
  );
}

/** Where a sticker started: the place of its first hop. */
export const originOf = (journey: readonly Hop[] | undefined): string | undefined => journey?.[0]?.place;

/** Adds a hop to these stickers and marks them changed so other devices of the same person pick it up. */
export async function appendHop(lib: Library, ids: readonly string[], hop: Hop, now: number = Date.now()): Promise<void> {
  await lib.db.transaction('rw', lib.db.stickers, async () => {
    for (const id of ids) {
      const sticker = await lib.db.stickers.get(id);
      if (!sticker || sticker.deletedAt !== null) continue;
      const journey = mergeJourney(sticker.journey, [hop]);
      await lib.db.stickers.update(id, { journey, updatedAt: Math.max(now, sticker.updatedAt + 1) });
    }
  });
}

/** Takes the hops a person added themselves out of every sticker here. Copies already given to others stay with them. */
export async function removeHops(lib: Library, hopIds: ReadonlySet<string>, now: number = Date.now()): Promise<number> {
  let removed = 0;
  await lib.db.transaction('rw', lib.db.stickers, async () => {
    const all = await lib.db.stickers.toArray();
    for (const sticker of all) {
      if (!sticker.journey?.length) continue;
      const kept = sticker.journey.filter((hop) => !hopIds.has(hop.id));
      if (kept.length === sticker.journey.length) continue;
      removed += sticker.journey.length - kept.length;
      await lib.db.stickers.update(sticker.id, { journey: kept.length ? kept : undefined, updatedAt: Math.max(now, sticker.updatedAt + 1) });
    }
  });
  return removed;
}

/** Stickers that have a trail, for the globe. */
export const withJourney = (stickers: readonly Sticker[]): Sticker[] => stickers.filter((s) => s.deletedAt === null && !!s.journey?.length);
