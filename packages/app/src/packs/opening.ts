// How a pack of newly received stickers is dealt out when it is opened: which card is how rare, in what order they
// come, and the one event the rest of the app can listen to. No pictures and no screen here, so it is easy to test.
import type { Sticker } from '@stickerkit/core';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export const RARITIES: readonly Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
export const RARITY_LABEL: Record<Rarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic', legendary: 'Legendary' };
export const rank = (r: Rarity) => RARITIES.indexOf(r);

/** Where a pack came from. `preview` is the sender trying it out: nothing is added and nothing is announced. */
export type PackSource = 'sync' | 'send' | 'bundle' | 'starter' | 'preview';

/** Cards shown together in one go, so a big pack goes quickly. */
export const BATCH = 3;
/** Most cards dealt out. A bigger pack keeps its best ones and the rest show in the summary. */
export const MAX_CARDS = 60;
/** Most pictures in the closing summary. */
export const MAX_SUMMARY = 24;

export interface PackCard {
  sticker: Sticker;
  rarity: Rarity;
}

export interface Pack {
  source: PackSource;
  cards: PackCard[];
  /** Stickers in the pack beyond the cards turned over. */
  more: number;
  /** Everything new that arrived, for the summary. */
  stickers: Sticker[];
  /** Stickers that came in but were already in the library. They were merged into the one already here, not copied. */
  owned: Sticker[];
  best: Rarity;
}

/**
 * Rarity comes from what the sticker is, never from chance at the moment of opening, so the same sticker is always
 * the same rarity: moving ones, ones with sound, hand-made edits, ones with a credited author or emoji, and a little
 * luck taken from the picture's own fingerprint.
 */
export function rarityOf(sticker: Sticker): Rarity {
  let score = 0;
  if (sticker.animated) score += 2;
  if (sticker.hasAudio) score += 1;
  if (sticker.recipe) score += 1;
  if (sticker.author || sticker.emoji?.length) score += 1;
  const luck = Number.parseInt(sticker.hash.slice(0, 2), 16);
  if (Number.isFinite(luck)) score += luck < 8 ? 3 : luck < 40 ? 1 : 0;
  return score >= 6 ? 'legendary' : score >= 4 ? 'epic' : score >= 3 ? 'rare' : score >= 2 ? 'uncommon' : 'common';
}

/** The cards in batch `n` (0 is the first), a few at a time. */
export function batchOf(cards: PackCard[], n: number, size = BATCH): PackCard[] {
  return cards.slice(n * size, n * size + size);
}
export const batchCount = (cards: PackCard[], size = BATCH) => Math.ceil(cards.length / size);

/** The best come last, as in a real pack: common first, the rarest as the final card. */
export function buildPack(stickers: Sticker[], source: PackSource, owned: Sticker[] = []): Pack {
  const rated = stickers.map((sticker) => ({ sticker, rarity: rarityOf(sticker) }));
  const best = rated.reduce<Rarity>((top, c) => (rank(c.rarity) > rank(top) ? c.rarity : top), 'common');
  // Keep the best when there are too many, then lay out from the least rare up. The sort is stable.
  const kept = [...rated].sort((a, b) => rank(b.rarity) - rank(a.rarity)).slice(0, MAX_CARDS);
  const cards = kept.sort((a, b) => rank(a.rarity) - rank(b.rarity));
  return { source, cards, more: rated.length - cards.length, stickers, owned, best };
}

/** What `pack-opened` carries. Sent when a person finishes (or skips) opening, or straight away when opening is turned off. */
export interface PackOpenedDetail {
  source: Exclude<PackSource, 'preview'>;
  /** How many stickers were in the pack. */
  stickers: number;
  /** How many more were already in the library and were merged instead of added. */
  merged?: number;
  animated: number;
  best: Rarity;
  /** Ids of the stickers, so a listener can look them up. */
  ids: string[];
  /** False when opening is turned off or the person skipped. Listeners should count the pack either way. */
  shown: boolean;
}

export const PACK_OPENED = 'stickerkit:pack-opened';

export function packOpenedDetail(pack: Pack, shown: boolean): PackOpenedDetail {
  return {
    source: pack.source === 'preview' ? 'sync' : pack.source,
    stickers: pack.stickers.length,
    merged: pack.owned.length,
    animated: pack.stickers.filter((s) => s.animated).length,
    best: pack.best,
    ids: pack.stickers.map((s) => s.id),
    shown,
  };
}

/** Announces a pack. A DOM event on `window`, so another part of the app can listen without importing this one. */
export function emitPackOpened(detail: PackOpenedDetail, target: EventTarget = window) {
  target.dispatchEvent(new CustomEvent<PackOpenedDetail>(PACK_OPENED, { detail }));
}

export function onPackOpened(handler: (detail: PackOpenedDetail) => void, target: EventTarget = window): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<PackOpenedDetail>).detail);
  target.addEventListener(PACK_OPENED, listener);
  return () => target.removeEventListener(PACK_OPENED, listener);
}

/** A short buzz on phones, stronger for rarer cards. Does nothing where there is no way to vibrate. */
export function buzzFor(rarity: Rarity): number[] {
  return { common: [8], uncommon: [14], rare: [20, 40, 20], epic: [30, 40, 30, 40, 30], legendary: [40, 50, 40, 50, 80] }[rarity];
}
