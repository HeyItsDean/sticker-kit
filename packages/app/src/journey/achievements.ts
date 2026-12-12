// Badges and the numbers behind them. Everything is worked out on this device from the library and a few counters.
import type { Sticker } from '@stickerkit/core';
import { dayKey, type JourneyState } from './store';

export interface Stats {
  stickers: number;
  made: number;
  collections: number;
  shared: number;
  received: number;
  packs: number;
  /** Different countries in your hops, and your own if journeys are on. */
  countries: number;
  /** Most different countries on any one sticker's trail. */
  trail: number;
  streak: number;
  bestStreak: number;
}

export interface Badge {
  id: string;
  title: string;
  blurb: string;
  emoji: string;
  goal: number;
  value(stats: Stats): number;
}

const day = (key: string) => Date.parse(`${key}T00:00:00Z`) / 86_400_000;

/** Days in a row, counting back from today (or yesterday, so the streak survives until the day is over). */
export function streakOf(days: readonly string[], today: string): { streak: number; best: number } {
  const unique = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let previous = NaN;
  for (const key of unique) {
    run = day(key) - previous === 1 ? run + 1 : 1;
    previous = day(key);
    best = Math.max(best, run);
  }
  const last = unique.at(-1);
  const gap = last === undefined ? Infinity : day(today) - day(last);
  return { streak: gap <= 1 ? run : 0, best };
}

export function buildStats(stickers: readonly Sticker[], collections: number, state: JourneyState, now: number = Date.now()): Stats {
  const live = stickers.filter((s) => s.deletedAt === null);
  const places = new Set<string>();
  let trail = 0;
  for (const s of live) {
    const here = new Set(s.journey?.map((h) => h.place));
    here.forEach((p) => places.add(p));
    trail = Math.max(trail, here.size);
  }
  if (state.on && state.place) places.add(state.place);
  const { streak, best } = streakOf(state.days, dayKey(now));
  return {
    stickers: live.length,
    made: Math.max(state.counters.made, live.filter((s) => s.recipe).length),
    collections,
    shared: state.counters.shared,
    received: state.counters.received,
    packs: state.counters.packs,
    countries: places.size,
    trail,
    streak,
    bestStreak: best,
  };
}

export const BADGES: readonly Badge[] = [
  { id: 'first', emoji: '🌱', title: 'First sticker', blurb: 'Add your first sticker', goal: 1, value: (s) => s.stickers },
  { id: 'pocket', emoji: '🎒', title: 'Pocketful', blurb: 'Collect 25 stickers', goal: 25, value: (s) => s.stickers },
  { id: 'hoard', emoji: '🐉', title: 'Dragon hoard', blurb: 'Collect 200 stickers', goal: 200, value: (s) => s.stickers },
  { id: 'maker', emoji: '🎨', title: 'Maker', blurb: 'Make or edit a sticker', goal: 1, value: (s) => s.made },
  { id: 'artist', emoji: '🖌️', title: 'Studio', blurb: 'Make or edit 10 stickers', goal: 10, value: (s) => s.made },
  { id: 'curator', emoji: '🗂️', title: 'Curator', blurb: 'Keep 3 collections', goal: 3, value: (s) => s.collections },
  { id: 'share1', emoji: '💌', title: 'Hello, friend', blurb: 'Share a sticker with someone', goal: 1, value: (s) => s.shared },
  { id: 'share25', emoji: '🎁', title: 'Generous', blurb: 'Share 25 stickers', goal: 25, value: (s) => s.shared },
  { id: 'receive1', emoji: '📬', title: 'Special delivery', blurb: 'Receive a sticker from someone', goal: 1, value: (s) => s.received },
  { id: 'receive20', emoji: '🤝', title: 'Pen pal', blurb: 'Receive 20 stickers', goal: 20, value: (s) => s.received },
  { id: 'pack1', emoji: '✨', title: 'Pack opener', blurb: 'Open a pack', goal: 1, value: (s) => s.packs },
  { id: 'pack10', emoji: '🃏', title: 'Pack rat', blurb: 'Open 10 packs', goal: 10, value: (s) => s.packs },
  { id: 'passport', emoji: '🛂', title: 'Passport', blurb: 'Meet 2 countries', goal: 2, value: (s) => s.countries },
  { id: 'globetrotter', emoji: '🧭', title: 'Globetrotter', blurb: 'Meet 5 countries', goal: 5, value: (s) => s.countries },
  { id: 'world', emoji: '🌍', title: 'World tour', blurb: 'Meet 12 countries', goal: 12, value: (s) => s.countries },
  { id: 'long-way', emoji: '🛫', title: 'Long way home', blurb: 'A sticker that has been through 3 countries', goal: 3, value: (s) => s.trail },
  { id: 'streak3', emoji: '🔥', title: 'On a roll', blurb: 'Be active 3 days in a row', goal: 3, value: (s) => s.bestStreak },
  { id: 'streak7', emoji: '🌟', title: 'Week of stickers', blurb: 'Be active 7 days in a row', goal: 7, value: (s) => s.bestStreak },
];

export const earned = (stats: Stats): Badge[] => BADGES.filter((b) => b.value(stats) >= b.goal);
