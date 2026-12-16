// The starter pack: what is in it, and what unlocks what. No pictures here, only the list, so it is easy to test.
// The art itself is drawn in art.ts. Everything is original work made for Sticker Kit and given away as CC0.
import type { Category } from '@stickerkit/core';

export interface StarterItem {
  /** Never changes: it is how the app remembers what has already been handed over. */
  id: string;
  kind: Category;
  name: string;
  emoji: string;
  /** 'base' arrives with the welcome pack. Anything else is a badge id (journey/achievements.ts) that unlocks it. */
  unlock: 'base' | string;
  /** Emoticons only: the text itself. */
  text?: string;
}

export const STARTER_CREATOR = 'Sticker Kit';
export const STARTER_LICENSE = 'cc0';
export const STARTER_TAG = 'starter';

/** One collection per kind, since a collection holds one kind of thing. Together they are the Starter pack. */
export const STARTER_COLLECTION: Record<Category, string> = {
  stickers: 'Starter stickers',
  gifs: 'Starter animations',
  emoticons: 'Starter emoticons',
  soundbites: 'Starter soundbites',
};

const s = (id: string, name: string, emoji: string, unlock = 'base'): StarterItem => ({ id, kind: 'stickers', name, emoji, unlock });
const a = (id: string, name: string, emoji: string, unlock = 'base'): StarterItem => ({ id, kind: 'gifs', name, emoji, unlock });
const e = (id: string, text: string, name: string, unlock = 'base'): StarterItem => ({ id, kind: 'emoticons', name, emoji: '💬', unlock, text });

export const STARTER_ITEMS: readonly StarterItem[] = [
  // The welcome pack.
  s('blob-happy', 'Happy blob', '😀'),
  s('blob-wink', 'Winking blob', '😉'),
  s('blob-love', 'Blob in love', '😍'),
  s('blob-cool', 'Cool blob', '😎'),
  s('blob-sleepy', 'Sleepy blob', '😴'),
  s('blob-shock', 'Shocked blob', '😲'),
  s('heart', 'Big heart', '❤️'),
  s('star', 'Gold star', '⭐'),
  a('blob-bounce', 'Bouncing blob', '🟣'),
  a('heart-pulse', 'Heartbeat', '💓'),
  a('star-spin', 'Spinning star', '🌟'),
  e('smile', ':-)', 'Smile'),
  e('grin', ':D', 'Big grin'),
  e('wink', ';-)', 'Wink'),
  e('love', '<3', 'Heart'),
  e('hmm', 'o_O', 'Hmm'),
  e('shrug', '¯\\_(ツ)_/¯', 'Shrug'),
  e('hug', '(づ｡◕‿‿◕｡)づ', 'Hug'),
  e('cheer', '\\(^o^)/', 'Hooray'),
  // Unlocked as badges are earned (ids come from journey/achievements.ts).
  s('blob-painter', 'Painter blob', '🎨', 'maker'),
  e('sparkle', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', 'Sparkle throw', 'maker'),
  s('blob-star-eyes', 'Starry-eyed blob', '🤩', 'artist'),
  a('blob-wave', 'Waving blob', '👋', 'share1'),
  s('blob-mail', 'Blob with a letter', '💌', 'share1'),
  s('blob-crown', 'Crowned blob', '👑', 'share25'),
  s('blob-parcel', 'Blob with a parcel', '📦', 'receive1'),
  e('thanks', '(*^‿^*)', 'Thank you', 'receive1'),
  a('pack-sparkle', 'Twinkling pack', '✨', 'pack1'),
  s('blob-wizard', 'Wizard blob', '🧙', 'pack10'),
  s('blob-globe', 'Globe-trotter blob', '🌍', 'passport'),
  a('blob-dance', 'Dancing blob', '💃', 'globetrotter'),
  s('blob-trophy', 'Blob with a trophy', '🏆', 'studio50'),
];

export interface StarterState {
  /** Ids already handed over. */
  delivered: string[];
}

export const EMPTY_STARTER: StarterState = { delivered: [] };

/** What should be handed over now: the welcome pack, and whatever the earned badges have unlocked, minus what is already in. */
export function dueItems(delivered: readonly string[], earnedBadges: Iterable<string>, items: readonly StarterItem[] = STARTER_ITEMS): StarterItem[] {
  const have = new Set(delivered);
  const earned = new Set(earnedBadges);
  return items.filter((item) => !have.has(item.id) && (item.unlock === 'base' || earned.has(item.unlock)));
}

/** How many more things badges can still unlock, for the line in the menu. */
export const lockedCount = (earnedBadges: Iterable<string>, items: readonly StarterItem[] = STARTER_ITEMS): number => {
  const earned = new Set(earnedBadges);
  return items.filter((item) => item.unlock !== 'base' && !earned.has(item.unlock)).length;
};

export function parseStarter(raw: unknown, items: readonly StarterItem[] = STARTER_ITEMS): StarterState {
  const from = (typeof raw === 'object' && raw !== null ? raw : {}) as { delivered?: unknown };
  const known = new Set(items.map((i) => i.id));
  return { delivered: Array.isArray(from.delivered) ? from.delivered.filter((id): id is string => typeof id === 'string' && known.has(id)) : [] };
}
