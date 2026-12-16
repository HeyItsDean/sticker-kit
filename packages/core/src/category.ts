// The three kinds of things Sticker Kit keeps. Each lives in collections of its own kind, and nothing lives outside a
// collection: anything with no home is put into the default collection for its kind (see Library.ensureHomes).

import type { Sticker } from './types';

export type Category = 'stickers' | 'gifs' | 'emoticons' | 'soundbites';

export const CATEGORIES: readonly Category[] = ['stickers', 'gifs', 'emoticons', 'soundbites'];

export const CATEGORY_LABEL: Record<Category, string> = { stickers: 'Stickers', gifs: 'Animations', emoticons: 'Emoticons', soundbites: 'Soundbites' };

/** What one and many of a kind are called, for counts: "1 sticker", "3 animations", "2 emoticons". */
const NOUN: Record<Category, [string, string]> = { stickers: ['sticker', 'stickers'], gifs: ['animation', 'animations'], emoticons: ['emoticon', 'emoticons'], soundbites: ['soundbite', 'soundbites'] };
export const countLabel = (n: number, kind: Category = 'stickers'): string => `${n} ${NOUN[kind][n === 1 ? 0 : 1]}`;

/** What the animations home was called before the rename. Libraries that have it keep using it. */
export const LEGACY_GIF_HOME = 'My GIFs';

/** Name of the collection that takes whatever arrives without one. */
export const HOME_NAME: Record<Category, string> = { stickers: 'My stickers', gifs: 'My animations', emoticons: 'My emoticons', soundbites: 'My soundbites' };

export const isCategory = (value: unknown): value is Category => typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);

/** A soundbite is a short sound. An emoticon is a short piece of text like :-) kept with a small picture of it. Moving pictures are GIFs; the rest are stickers. */
export const categoryOf = (item: Pick<Sticker, 'animated' | 'text'> & Partial<Pick<Sticker, 'mime'>>): Category =>
  item.mime?.startsWith('audio/') ? 'soundbites' : item.text ? 'emoticons' : item.animated ? 'gifs' : 'stickers';

export const MAX_EMOTICON = 60;

/** Tidies an emoticon: one line, no control characters, at most 60 characters. Empty when nothing is left. */
export function cleanEmoticon(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, MAX_EMOTICON).join('');
}
