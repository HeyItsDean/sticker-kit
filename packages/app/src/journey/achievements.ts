// Badges and the numbers behind them. Everything is worked out on this device from the library and a few counters.
import type { Sticker } from '@stickerkit/core';
import type { JourneyState } from './store';

export interface Stats {
  stickers: number;
  made: number;
  collections: number;
  shared: number;
  received: number;
  /** Packs opened. */
  packs: number;
  /** Packs and collections sent to someone. */
  packsShared: number;
  /** Different countries in your hops, and your own if journeys are on. */
  countries: number;
  /** Most different countries on any one sticker's trail. */
  trail: number;
}

/** What a badge is about. Making, sharing and packs come first: they are what the app wants to encourage. */
export type BadgeGroup = 'make' | 'share' | 'packs' | 'collect' | 'world';

export const BADGE_GROUPS: { id: BadgeGroup; title: string }[] = [
  { id: 'make', title: 'Make' },
  { id: 'share', title: 'Share' },
  { id: 'packs', title: 'Packs' },
  { id: 'collect', title: 'Collect' },
  { id: 'world', title: 'Around the world' },
];

export interface Badge {
  id: string;
  group: BadgeGroup;
  title: string;
  blurb: string;
  emoji: string;
  goal: number;
  value(stats: Stats): number;
}

export function buildStats(stickers: readonly Sticker[], collections: number, state: JourneyState): Stats {
  const live = stickers.filter((s) => s.deletedAt === null);
  const places = new Set<string>();
  let trail = 0;
  for (const s of live) {
    const here = new Set(s.journey?.map((h) => h.place));
    here.forEach((p) => places.add(p));
    trail = Math.max(trail, here.size);
  }
  if (state.on && state.place) places.add(state.place);
  return {
    stickers: live.length,
    made: Math.max(state.counters.made, live.filter((s) => s.recipe).length),
    collections,
    shared: state.counters.shared,
    received: state.counters.received,
    packs: state.counters.packs,
    packsShared: state.counters.packsShared,
    countries: places.size,
    trail,
  };
}

export const BADGES: readonly Badge[] = [
  { id: 'maker', group: 'make', emoji: '🎨', title: 'Maker', blurb: 'Make or edit a sticker', goal: 1, value: (s) => s.made },
  { id: 'artist', group: 'make', emoji: '🖌️', title: 'Studio', blurb: 'Make or edit 10 stickers', goal: 10, value: (s) => s.made },
  { id: 'studio50', group: 'make', emoji: '🏭', title: 'Sticker factory', blurb: 'Make or edit 50 stickers', goal: 50, value: (s) => s.made },
  { id: 'share1', group: 'share', emoji: '💌', title: 'Hello, friend', blurb: 'Share a sticker with someone', goal: 1, value: (s) => s.shared },
  { id: 'share25', group: 'share', emoji: '🎁', title: 'Generous', blurb: 'Share 25 stickers', goal: 25, value: (s) => s.shared },
  { id: 'share100', group: 'share', emoji: '📣', title: 'Sticker celebrity', blurb: 'Share 100 stickers', goal: 100, value: (s) => s.shared },
  { id: 'receive1', group: 'share', emoji: '📬', title: 'Special delivery', blurb: 'Receive a sticker from someone', goal: 1, value: (s) => s.received },
  { id: 'receive20', group: 'share', emoji: '🤝', title: 'Pen pal', blurb: 'Receive 20 stickers', goal: 20, value: (s) => s.received },
  { id: 'packshare1', group: 'packs', emoji: '📦', title: 'Pack sender', blurb: 'Share a pack with someone', goal: 1, value: (s) => s.packsShared },
  { id: 'packshare5', group: 'packs', emoji: '🚚', title: 'Pack courier', blurb: 'Share 5 packs', goal: 5, value: (s) => s.packsShared },
  { id: 'pack1', group: 'packs', emoji: '✨', title: 'Pack opener', blurb: 'Open a pack', goal: 1, value: (s) => s.packs },
  { id: 'pack10', group: 'packs', emoji: '🃏', title: 'Pack rat', blurb: 'Open 10 packs', goal: 10, value: (s) => s.packs },
  { id: 'first', group: 'collect', emoji: '🌱', title: 'First sticker', blurb: 'Add your first sticker', goal: 1, value: (s) => s.stickers },
  { id: 'pocket', group: 'collect', emoji: '🎒', title: 'Pocketful', blurb: 'Collect 25 stickers', goal: 25, value: (s) => s.stickers },
  { id: 'hoard', group: 'collect', emoji: '🐉', title: 'Dragon hoard', blurb: 'Collect 200 stickers', goal: 200, value: (s) => s.stickers },
  { id: 'curator', group: 'collect', emoji: '🗂️', title: 'Curator', blurb: 'Keep 3 collections', goal: 3, value: (s) => s.collections },
  { id: 'passport', group: 'world', emoji: '🛂', title: 'Passport', blurb: 'Meet 2 countries', goal: 2, value: (s) => s.countries },
  { id: 'globetrotter', group: 'world', emoji: '🧭', title: 'Globetrotter', blurb: 'Meet 5 countries', goal: 5, value: (s) => s.countries },
  { id: 'world', group: 'world', emoji: '🌍', title: 'World tour', blurb: 'Meet 12 countries', goal: 12, value: (s) => s.countries },
  { id: 'long-way', group: 'world', emoji: '🛫', title: 'Long way home', blurb: 'A sticker that has been through 3 countries', goal: 3, value: (s) => s.trail },
];

export const earned = (stats: Stats): Badge[] => BADGES.filter((b) => b.value(stats) >= b.goal);
